/**
 * Google Sheets implementation of Store.
 *
 * Request budget rules (see docs/request-budget.md):
 * - Reads: whole tabs, cached (memory + Cache API, TTL 12 s), several tabs per values:batchGet call.
 *   Concurrent loads of the same tab inside an isolate are de-duplicated.
 * - Writes: every commit = ONE spreadsheets:batchUpdate (appendCells + updateCells across tabs),
 *   atomic. Updates only touch the patched cells, so concurrent edits of different fields merge
 *   naturally (field-level merge); increments use getFresh() first.
 * - Row lookup: rows are never deleted, so the row number from the cached snapshot is stable and
 *   doubles as the code -> row index (no KV writes needed). Locally appended rows have an unknown
 *   row number until the next refresh; updating one triggers a single fresh read.
 * - Failures: backoff inside the request, then the batch goes to the KV retry queue (flushed by cron).
 */
import { TABS, colLetter, columnsOf, keyOf, rowFromValues, toCell, type ColType, type RowOf, type TabName } from '../../shared/tabs';
import { getAccessToken } from '../google/auth';
import { SheetsClient, SheetsHttpError, cellData, type Cell } from '../google/sheets';
import { STALE_MAX_MS, TAB_TTL_MS, edgeDelete, edgeGet, edgePut, ttlFor, type RawTab } from './cache';
import { enqueue, flush } from './retryQueue';
import type { CommitResult, ReadOpts, Store, WriteOp } from './Store';

interface Snapshot {
  headers: string[];
  rows: Record<string, unknown>[];
  /** 1-based sheet row number for rows[i]; -1 = appended locally, number unknown */
  rowNums: number[];
  index: Map<string, number>;
  fetchedAt: number;
}

export class RowNotFoundError extends Error {}

// Module-level (per isolate) caches, shared by all requests served by this isolate.
const snapshots = new Map<string, Snapshot>();
const inflight = new Map<string, Promise<void>>();
const sheetIdCache = new Map<string, Record<string, number>>();
/** tabs already checked / created by ensureTabs in this isolate */
const ensured = new Set<string>();

export function resetSheetsCaches(): void {
  snapshots.clear();
  inflight.clear();
  sheetIdCache.clear();
}

export interface SheetsStoreOptions {
  spreadsheetId: string;
  client: SheetsClient;
  kv: KVNamespace;
  ttlMs?: number;
  now?: () => number;
}

export class SheetsStore implements Store {
  private id: string;
  private client: SheetsClient;
  private kv: KVNamespace;
  private ttl: number;
  private now: () => number;
  /**
   * Set for page loads (GET requests): a tab past its TTL but younger than STALE_MAX_MS is served at once and
   * refreshed from Sheets in the background (stale-while-revalidate). Writes never use it.
   */
  background?: (p: Promise<unknown>) => void;

  constructor(opts: SheetsStoreOptions) {
    this.id = opts.spreadsheetId;
    this.client = opts.client;
    this.kv = opts.kv;
    this.ttl = opts.ttlMs ?? TAB_TTL_MS;
    this.now = opts.now ?? Date.now;
  }

  /** 0 = no caching (scripts); otherwise config tabs get the longer TTL. */
  private ttlOf(tab: TabName): number {
    return this.ttl <= 0 ? 0 : ttlFor(tab, this.ttl);
  }

  private k(tab: TabName): string {
    return `${this.id}/${tab}`;
  }

  private build(tab: TabName, raw: RawTab): Snapshot {
    const values = raw.values ?? [];
    const headers = values.length > 0 && values[0].length > 0 ? values[0].map((h) => String(h).trim()) : columnsOf(tab);
    const key = keyOf(tab);
    const keyIdx = headers.indexOf(key);
    const rows: Record<string, unknown>[] = [];
    const rowNums: number[] = [];
    const index = new Map<string, number>();
    for (let i = 1; i < values.length; i++) {
      const v = values[i];
      if (!v || keyIdx < 0 || v[keyIdx] === undefined || v[keyIdx] === '') continue;
      const row = rowFromValues(tab, headers, v) as Record<string, unknown>;
      index.set(String(row[key]), rows.length);
      rows.push(row);
      rowNums.push(i + 1);
    }
    return { headers, rows, rowNums, index, fetchedAt: raw.fetchedAt };
  }

  /** Ensure snapshots for these tabs are loaded and fresh enough. */
  private async load(tabs: readonly TabName[], fresh: boolean): Promise<void> {
    const bg = this.background;
    if (fresh || !bg) return this.loadNow(tabs, fresh);
    const now = this.now();
    const stale: TabName[] = [];
    const blocking: TabName[] = [];
    for (const t of new Set(tabs)) {
      const s = snapshots.get(this.k(t));
      const age = s ? now - s.fetchedAt : Infinity;
      if (age < this.ttlOf(t)) continue;
      if (age < STALE_MAX_MS) stale.push(t);
      else blocking.push(t);
    }
    if (blocking.length) {
      // not in this isolate's memory: a recent copy in the edge cache is good enough, refreshed behind it
      const hits = await Promise.all(blocking.map((t) => edgeGet(this.id, t, this.now(), STALE_MAX_MS)));
      for (let i = blocking.length - 1; i >= 0; i--) {
        const h = hits[i];
        if (!h) continue;
        snapshots.set(this.k(blocking[i]), this.build(blocking[i], h));
        if (this.now() - h.fetchedAt >= this.ttlOf(blocking[i])) stale.push(blocking[i]);
        blocking.splice(i, 1);
      }
    }
    const refresh = stale.filter((t) => !inflight.has(this.k(t)));
    if (refresh.length) bg(this.loadNow(refresh, true).catch(() => {}));
    if (blocking.length) await this.loadNow(blocking, false);
  }

  private async loadNow(tabs: readonly TabName[], fresh: boolean): Promise<void> {
    const now = this.now();
    let need = [...new Set(tabs)].filter((t) => {
      const s = snapshots.get(this.k(t));
      return fresh || !s || now - s.fetchedAt >= this.ttlOf(t);
    });
    if (need.length === 0) return;

    // share loads already in flight in this isolate (non-fresh reads only)
    const waiting = fresh ? [] : need.filter((t) => inflight.has(this.k(t)));
    need = need.filter((t) => !waiting.includes(t));

    let p: Promise<void> | null = null;
    if (need.length) {
      const toLoad = need;
      p = (async () => {
        let remaining = toLoad;
        if (!fresh) {
          // edge cache (shared by isolates of this colo)
          const hits = await Promise.all(remaining.map((t) => edgeGet(this.id, t, this.now())));
          remaining = remaining.filter((t, i) => {
            const h = hits[i];
            if (h && this.now() - h.fetchedAt < this.ttlOf(t)) {
              snapshots.set(this.k(t), this.build(t, h));
              return false;
            }
            return true;
          });
          if (remaining.length === 0) return;
        }
        if (!fresh) {
          // piggyback: refresh other in-use tabs that are past half their TTL in the SAME request,
          // so hot tabs expire together instead of costing one read each
          const now2 = this.now();
          for (const [k, s] of snapshots) {
            if (!k.startsWith(`${this.id}/`)) continue;
            const t = k.slice(this.id.length + 1) as TabName;
            if (!remaining.includes(t) && !inflight.has(k) && now2 - s.fetchedAt >= this.ttlOf(t) / 2) remaining.push(t);
          }
        }
        const res = await this.client.batchGet(remaining.map((t) => `'${t}'!A1:ZZ`));
        const fetchedAt = this.now();
        await Promise.all(
          remaining.map((t, i) => {
            const raw: RawTab = { values: (res[i]?.values ?? []) as Cell[][], fetchedAt };
            snapshots.set(this.k(t), this.build(t, raw));
            return edgePut(this.id, t, raw);
          }),
        );
      })();
      // registered synchronously, before any await, so concurrent callers find it
      for (const t of toLoad) inflight.set(this.k(t), p);
    }
    try {
      await Promise.all([...waiting.map((t) => inflight.get(this.k(t))), p]);
    } finally {
      if (p) for (const t of need) if (inflight.get(this.k(t)) === p) inflight.delete(this.k(t));
    }
  }

  private snap(tab: TabName): Snapshot {
    const s = snapshots.get(this.k(tab));
    if (!s) throw new Error(`tab not loaded: ${tab}`);
    return s;
  }

  async list<T extends TabName>(tab: T, opts?: ReadOpts): Promise<RowOf<T>[]> {
    await this.load([tab], !!opts?.fresh);
    return this.snap(tab).rows.slice() as RowOf<T>[];
  }

  async listMany<T extends TabName>(tabs: readonly T[], opts?: ReadOpts): Promise<{ [K in T]: RowOf<K>[] }> {
    await this.load(tabs, !!opts?.fresh);
    const out = {} as Record<string, unknown>;
    for (const t of tabs) out[t] = this.snap(t).rows.slice();
    return out as { [K in T]: RowOf<K>[] };
  }

  async get<T extends TabName>(tab: T, key: string, opts?: ReadOpts): Promise<RowOf<T> | null> {
    await this.load([tab], !!opts?.fresh);
    const s = this.snap(tab);
    const i = s.index.get(key);
    return i === undefined ? null : (s.rows[i] as RowOf<T>);
  }

  async find<T extends TabName>(tab: T, pred: (row: RowOf<T>) => boolean, opts?: ReadOpts): Promise<RowOf<T> | null> {
    await this.load([tab], !!opts?.fresh);
    return ((this.snap(tab).rows as RowOf<T>[]).find(pred) ?? null) as RowOf<T> | null;
  }

  async getFresh<T extends TabName>(tab: T, key: string): Promise<RowOf<T> | null> {
    await this.load([tab], false);
    const s = this.snap(tab);
    const i = s.index.get(key);
    const rowNum = i === undefined ? -1 : s.rowNums[i];
    if (rowNum > 0) {
      const last = colLetter(Math.max(0, s.headers.length - 1));
      const values = await this.client.get(`'${tab}'!A${rowNum}:${last}${rowNum}`);
      const row = rowFromValues(tab, s.headers, values[0] ?? []) as Record<string, unknown>;
      if (String(row[keyOf(tab)]) === key) {
        s.rows[i!] = row;
        return row as RowOf<T>;
      }
    }
    await this.load([tab], true);
    return this.get(tab, key);
  }

  /** Create missing tabs (with header row) so a new feature works on an existing spreadsheet without init-sheet. */
  async ensureTabs(tabs: TabName[]): Promise<void> {
    const flag = (t: TabName) => `sheets:has:${this.id}:${t}`;
    const todo: TabName[] = [];
    for (const t of tabs) if (!ensured.has(flag(t)) && !(await this.kv.get(flag(t)).catch(() => null))) todo.push(t);
    if (!todo.length) return;
    const meta = await this.client.metadata();
    const have = new Set(meta.sheets.map((s) => s.properties.title));
    const add = todo.filter((t) => !have.has(t));
    if (add.length) {
      await this.client.batchUpdate(
        add.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1, columnCount: Math.max(26, columnsOf(title).length + 4) } } } })),
      );
      const ids = Object.fromEntries((await this.client.metadata()).sheets.map((s) => [s.properties.title, s.properties.sheetId]));
      await this.client.batchUpdate(
        add.map((t) => ({
          updateCells: {
            range: { sheetId: ids[t], startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: columnsOf(t).length },
            rows: [{ values: columnsOf(t).map((c) => cellData(c)) }],
            fields: 'userEnteredValue',
          },
        })),
      );
      sheetIdCache.delete(this.id);
      await this.kv.delete(`sheets:meta:${this.id}`).catch(() => {});
    }
    for (const t of todo) {
      ensured.add(flag(t));
      await this.kv.put(flag(t), '1').catch(() => {});
    }
  }

  private async sheetIds(required: TabName[]): Promise<Record<string, number>> {
    let ids = sheetIdCache.get(this.id);
    const kvKey = `sheets:meta:${this.id}`;
    if (!ids) {
      ids = ((await this.kv.get(kvKey, 'json').catch(() => null)) as Record<string, number> | null) ?? undefined;
      if (ids) sheetIdCache.set(this.id, ids);
    }
    if (!ids || required.some((t) => ids![t] === undefined)) {
      const meta = await this.client.metadata();
      ids = Object.fromEntries(meta.sheets.map((s) => [s.properties.title, s.properties.sheetId]));
      sheetIdCache.set(this.id, ids);
      await this.kv.put(kvKey, JSON.stringify(ids)).catch(() => {});
      const missing = required.filter((t) => ids![t] === undefined);
      if (missing.length) throw new Error(`missing tabs ${missing.join(', ')}: run "npm run init-sheet"`);
    }
    return ids;
  }

  /** Build and send the single batchUpdate request. Throws on failure. */
  async commitNow(ops: WriteOp[]): Promise<void> {
    if (ops.length === 0) return;
    const tabs = [...new Set(ops.map((o) => o.tab))];
    const ids = await this.sheetIds(tabs);
    await this.load(tabs, false);

    // resolve row numbers for updates (one fresh read per tab if a row number is unknown)
    const unresolved = new Set<TabName>();
    for (const op of ops) {
      if (op.op !== 'update') continue;
      const s = this.snap(op.tab);
      const i = s.index.get(op.key);
      if (i === undefined || s.rowNums[i] < 0) unresolved.add(op.tab);
    }
    if (unresolved.size) await this.load([...unresolved], true);

    const requests: unknown[] = [];
    // self-healing schema: add header cells for columns defined in code but missing in the sheet
    for (const t of tabs) {
      const s = this.snap(t);
      const missing = columnsOf(t).filter((c) => !s.headers.includes(c));
      if (missing.length) {
        requests.push({
          updateCells: {
            range: { sheetId: ids[t], startRowIndex: 0, endRowIndex: 1, startColumnIndex: s.headers.length, endColumnIndex: s.headers.length + missing.length },
            rows: [{ values: missing.map((m) => cellData(m)) }],
            fields: 'userEnteredValue',
          },
        });
        s.headers.push(...missing);
      }
    }

    const appendsByTab = new Map<TabName, Record<string, unknown>[]>();
    for (const op of ops) {
      if (op.op === 'append') {
        const arr = appendsByTab.get(op.tab) ?? [];
        arr.push(op.row);
        appendsByTab.set(op.tab, arr);
      }
    }
    for (const [tab, rows] of appendsByTab) {
      const s = this.snap(tab);
      const cols = TABS[tab].cols as Record<string, ColType>;
      requests.push({
        appendCells: {
          sheetId: ids[tab],
          rows: rows.map((r) => ({ values: s.headers.map((h) => (h in cols ? cellData(toCell(cols[h], r[h])) : {})) })),
          fields: 'userEnteredValue',
        },
      });
    }
    for (const op of ops) {
      if (op.op !== 'update') continue;
      const s = this.snap(op.tab);
      const i = s.index.get(op.key);
      if (i === undefined || s.rowNums[i] < 0) throw new RowNotFoundError(`${op.tab}/${op.key}`);
      const rowNum = s.rowNums[i];
      const cols = TABS[op.tab].cols as Record<string, ColType>;
      for (const [field, value] of Object.entries(op.patch)) {
        if (!(field in cols) || field === keyOf(op.tab)) continue;
        const c = s.headers.indexOf(field);
        if (c < 0) continue;
        requests.push({
          updateCells: {
            range: { sheetId: ids[op.tab], startRowIndex: rowNum - 1, endRowIndex: rowNum, startColumnIndex: c, endColumnIndex: c + 1 },
            rows: [{ values: [cellData(toCell(cols[field], value))] }],
            fields: 'userEnteredValue',
          },
        });
      }
    }
    if (requests.length === 0) return;
    await this.client.batchUpdate(requests);
    this.applyLocal(ops);
    await Promise.all(tabs.map((t) => edgeDelete(this.id, t)));
  }

  /** Patch in-memory snapshots after a write (immutably replaces row objects). */
  private applyLocal(ops: WriteOp[]): void {
    for (const op of ops) {
      const s = snapshots.get(this.k(op.tab));
      if (!s) continue;
      const key = keyOf(op.tab);
      if (op.op === 'append') {
        s.index.set(String(op.row[key]), s.rows.length);
        s.rows.push({ ...op.row });
        s.rowNums.push(-1);
      } else {
        const i = s.index.get(op.key);
        if (i !== undefined) s.rows[i] = { ...s.rows[i], ...op.patch };
      }
    }
  }

  async commit(ops: WriteOp[]): Promise<CommitResult> {
    try {
      await this.commitNow(ops);
      return { queued: false };
    } catch (e) {
      if (e instanceof RowNotFoundError) throw e;
      if (e instanceof SheetsHttpError && !e.retryable) throw e;
      // Sheets unavailable / over quota: never lose the write.
      await enqueue(this.kv, ops, (e as Error).message);
      this.applyLocal(ops);
      return { queued: true };
    }
  }

  async flushRetryQueue(): Promise<number> {
    return flush(this.kv, (ops) => this.commitNow(ops));
  }
}

export function createSheetsStore(env: { KV: KVNamespace; GOOGLE_SHEET_ID?: string; GOOGLE_SERVICE_ACCOUNT_EMAIL?: string; GOOGLE_PRIVATE_KEY?: string }, fetchFn?: typeof fetch): SheetsStore {
  if (!env.GOOGLE_SHEET_ID || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_PRIVATE_KEY) {
    throw new Error('Google Sheets is not configured (GOOGLE_SHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY)');
  }
  const creds = { email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_PRIVATE_KEY };
  const client = new SheetsClient({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    getToken: () => getAccessToken(creds, env.KV, fetchFn),
    fetchFn,
  });
  return new SheetsStore({ spreadsheetId: env.GOOGLE_SHEET_ID, client, kv: env.KV });
}
