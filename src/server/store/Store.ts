import { TABS, emptyRow, type RowOf, type TabName } from '../../shared/tabs';

export interface ReadOpts {
  /** Bypass the read cache (costs a Sheets read). */
  fresh?: boolean;
}

export type WriteOp =
  | { op: 'append'; tab: TabName; row: Record<string, unknown> }
  | { op: 'update'; tab: TabName; key: string; patch: Record<string, unknown> };

export interface CommitResult {
  /** true when the write could not reach the backend and was put in the durable retry queue */
  queued: boolean;
}

/**
 * Storage abstraction. All business logic talks ONLY to this interface, so a D1Store can replace
 * SheetsStore without touching services/routes.
 *
 * Contract:
 * - Rows are never physically deleted (use `archived` / status columns), so row positions are stable.
 * - Event tabs (appendOnly in TABS) only receive appends.
 * - `commit` applies all ops atomically in ONE backend request when possible.
 */
export interface Store {
  list<T extends TabName>(tab: T, opts?: ReadOpts): Promise<RowOf<T>[]>;
  listMany<T extends TabName>(tabs: readonly T[], opts?: ReadOpts): Promise<{ [K in T]: RowOf<K>[] }>;
  get<T extends TabName>(tab: T, key: string, opts?: ReadOpts): Promise<RowOf<T> | null>;
  find<T extends TabName>(tab: T, pred: (row: RowOf<T>) => boolean, opts?: ReadOpts): Promise<RowOf<T> | null>;
  /** Uncached read of a single row (used for optimistic concurrency checks / increments). */
  getFresh<T extends TabName>(tab: T, key: string): Promise<RowOf<T> | null>;
  commit(ops: WriteOp[]): Promise<CommitResult>;
  /** Flush writes that previously failed (called by the cron Worker). Returns number flushed. */
  flushRetryQueue(): Promise<number>;
  /** Create tabs that do not exist yet, with their header row (Sheets only; tabs added after the first setup). */
  ensureTabs?(tabs: TabName[]): Promise<void>;
}

/** Unit of work: collect writes during a request, commit once (1 Sheets write request). */
export class Batch {
  readonly ops: WriteOp[] = [];
  constructor(private readonly store: Store) {}

  append<T extends TabName>(tab: T, row: Partial<RowOf<T>>): RowOf<T> {
    if (!TABS[tab]) throw new Error(`unknown tab ${tab}`);
    const full = { ...emptyRow(tab), ...row } as RowOf<T>;
    this.ops.push({ op: 'append', tab, row: full as Record<string, unknown> });
    return full;
  }

  update<T extends TabName>(tab: T, key: string, patch: Partial<RowOf<T>>): void {
    if (TABS[tab].appendOnly) throw new Error(`tab ${tab} is append-only`);
    // row appended in this same batch: fold the patch into the append
    const k = TABS[tab].key;
    const pendingAppend = this.ops.find((o) => o.op === 'append' && o.tab === tab && o.row[k] === key) as
      | Extract<WriteOp, { op: 'append' }>
      | undefined;
    if (pendingAppend) {
      Object.assign(pendingAppend.row, patch);
      return;
    }
    // merge consecutive updates of the same row
    const existing = this.ops.find((o) => o.op === 'update' && o.tab === tab && o.key === key) as
      | Extract<WriteOp, { op: 'update' }>
      | undefined;
    if (existing) Object.assign(existing.patch, patch);
    else this.ops.push({ op: 'update', tab, key, patch: { ...patch } as Record<string, unknown> });
  }

  get size(): number {
    return this.ops.length;
  }

  async commit(): Promise<CommitResult> {
    if (this.ops.length === 0) return { queued: false };
    const ops = this.ops.splice(0);
    return this.store.commit(ops);
  }
}

export class ConflictError extends Error {
  constructor(public fields: string[]) {
    super('conflict');
  }
}
