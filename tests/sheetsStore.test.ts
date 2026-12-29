import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { columnsOf } from '../src/shared/tabs';
import { resetTokenCache } from '../src/server/google/auth';
import { SheetsClient } from '../src/server/google/sheets';
import { SheetsStore, resetSheetsCaches } from '../src/server/store/SheetsStore';
import { pendingCount } from '../src/server/store/retryQueue';
import { Batch } from '../src/server/store/Store';
import { FakeCache, FakeSheets } from './fakeSheets';
import { MemoryKV } from './helpers';

function setup(opts: { ttlMs?: number } = {}) {
  const fake = new FakeSheets();
  for (const t of ['leads', 'call_logs', 'reminders', 'settings'] as const) fake.addTab(t, columnsOf(t));
  const kv = new MemoryKV();
  let clock = 1_700_000_000_000;
  const client = new SheetsClient({ spreadsheetId: 'S1', getToken: async () => 'tok', fetchFn: fake.fetch, sleep: async () => {}, retries: 3 });
  const store = new SheetsStore({ spreadsheetId: 'S1', client, kv: kv as unknown as KVNamespace, ttlMs: opts.ttlMs ?? 12_000, now: () => clock });
  return { fake, kv, store, advance: (ms: number) => (clock += ms) };
}

const lead = (code: string, extra: Record<string, unknown> = {}) => ({ code, full_name: 'Lead ' + code, phone_e164: '+212600000000', stage: 'new', call_attempts: 0, ...extra });

describe('SheetsStore', () => {
  beforeEach(() => {
    resetSheetsCaches();
    resetTokenCache();
  });
  afterEach(() => {
    delete (globalThis as { caches?: unknown }).caches;
  });

  it('reads several tabs with ONE batchGet and serves repeats from cache', async () => {
    const { fake, store, advance } = setup();
    await store.listMany(['leads', 'call_logs', 'reminders']);
    expect(fake.requests.reads).toBe(1);
    await store.list('leads');
    await store.get('leads', 'X');
    expect(fake.requests.reads).toBe(1);
    advance(13_000);
    await store.list('leads');
    expect(fake.requests.reads).toBe(2);
  });

  it('page loads get recent data at once and refresh it in the background', async () => {
    const { fake, store, advance } = setup();
    const bg: Promise<unknown>[] = [];
    store.background = (p) => void bg.push(p);
    await store.list('leads');
    expect(fake.requests.reads).toBe(1);
    advance(60_000); // past the 12 s TTL, younger than 1 h: answered from memory, refreshed behind
    await store.list('leads');
    expect(bg).toHaveLength(1);
    await Promise.all(bg);
    expect(fake.requests.reads).toBe(2);
    advance(2 * 60 * 60_000); // too old (over 1 h): the request waits for Sheets
    await store.list('leads');
    expect(bg).toHaveLength(1);
    expect(fake.requests.reads).toBe(3);
  });

  it('de-duplicates concurrent loads of the same tab', async () => {
    const { fake, store } = setup();
    await Promise.all([store.list('leads'), store.list('leads'), store.get('leads', 'A')]);
    expect(fake.requests.reads).toBe(1);
  });

  it('commits appends to several tabs + updates in ONE write request', async () => {
    const { fake, store } = setup();
    fake.addTab('notes', columnsOf('notes'));
    const b0 = new Batch(store);
    b0.append('leads', lead('AAA'));
    await b0.commit();
    await store.list('leads', { fresh: true }); // learn row numbers
    const writesBefore = fake.requests.writes;
    const b = new Batch(store);
    b.append('call_logs', { id: 'c1', lead_code: 'AAA', outcome: 'no_answer', created_at: '2024-01-01T00:00:00Z' });
    b.append('notes', { id: 'n1', lead_code: 'AAA', body: 'hi' });
    b.update('leads', 'AAA', { call_attempts: 1, last_outcome: 'no_answer' });
    await b.commit();
    expect(fake.requests.writes - writesBefore).toBe(1);
    const sheet = fake.tabs.get('leads')!.values;
    const h = sheet[0] as string[];
    expect(sheet[1][h.indexOf('call_attempts')]).toBe(1);
    expect(sheet[1][h.indexOf('last_outcome')]).toBe('no_answer');
    expect(fake.tabs.get('call_logs')!.values.length).toBe(2);
  });

  it('updates only the patched cells (field-level merge with concurrent edits)', async () => {
    const { fake, store } = setup();
    const h = columnsOf('leads');
    const row = h.map((c) => (c === 'code' ? 'L1' : c === 'full_name' ? 'Old' : c === 'city' ? 'Rabat' : ''));
    fake.tabs.get('leads')!.values.push(row);
    await store.list('leads');
    // someone else edits the city directly in the sheet
    fake.tabs.get('leads')!.values[1][h.indexOf('city')] = 'Casablanca';
    const b = new Batch(store);
    b.update('leads', 'L1', { full_name: 'New' });
    await b.commit();
    const r = fake.tabs.get('leads')!.values[1];
    expect(r[h.indexOf('full_name')]).toBe('New');
    expect(r[h.indexOf('city')]).toBe('Casablanca');
  });

  it('getFresh reads a single row (1 read) and sees external changes', async () => {
    const { fake, store } = setup();
    const h = columnsOf('leads');
    fake.tabs.get('leads')!.values.push(h.map((c) => (c === 'code' ? 'L1' : c === 'call_attempts' ? 1 : '')));
    await store.list('leads');
    fake.tabs.get('leads')!.values[1][h.indexOf('call_attempts')] = 5;
    const reads = fake.requests.reads;
    const fresh = await store.getFresh('leads', 'L1');
    expect(fresh?.call_attempts).toBe(5);
    expect(fake.requests.reads - reads).toBe(1);
    expect(fake.log.at(-1)).toMatch(/^get:'leads'!A2:/);
  });

  it('resolves the row of a locally appended row with one fresh read before updating it', async () => {
    const { fake, store } = setup();
    const b = new Batch(store);
    b.append('leads', lead('NEW1'));
    await b.commit();
    const reads = fake.requests.reads;
    const b2 = new Batch(store);
    b2.update('leads', 'NEW1', { stage: 'to_call' });
    await b2.commit();
    expect(fake.requests.reads - reads).toBe(1);
    const h = fake.tabs.get('leads')!.values[0] as string[];
    expect(fake.tabs.get('leads')!.values[1][h.indexOf('stage')]).toBe('to_call');
  });

  it('retries 429 with backoff and succeeds', async () => {
    const { fake, store } = setup();
    await store.list('leads');
    fake.failNext = [429, 503];
    const b = new Batch(store);
    b.append('leads', lead('R1'));
    const res = await b.commit();
    expect(res.queued).toBe(false);
    expect(fake.tabs.get('leads')!.values.length).toBe(2);
  });

  it('queues the write in KV when Sheets keeps failing, then the cron flush writes it', async () => {
    const { fake, store, kv } = setup();
    await store.list('leads');
    fake.failNext = [429, 429, 429, 429, 429];
    const b = new Batch(store);
    b.append('leads', lead('Q1'));
    const res = await b.commit();
    expect(res.queued).toBe(true);
    expect(fake.tabs.get('leads')!.values.length).toBe(1);
    // optimistic local view still shows the row
    expect(await store.get('leads', 'Q1')).not.toBeNull();
    expect(await pendingCount(kv as unknown as KVNamespace)).toBe(1);
    fake.failNext = [];
    expect(await store.flushRetryQueue()).toBe(1);
    expect(fake.tabs.get('leads')!.values.length).toBe(2);
    expect(await pendingCount(kv as unknown as KVNamespace)).toBe(0);
  });

  it('does not queue permanent errors (400)', async () => {
    const { fake, store } = setup();
    await store.list('leads');
    fake.failNext = [400];
    const b = new Batch(store);
    b.append('leads', lead('B1'));
    await expect(b.commit()).rejects.toThrow(/400/);
  });

  it('uses the edge cache across isolates and invalidates it on write', async () => {
    const cache = new FakeCache();
    (globalThis as { caches?: unknown }).caches = { default: cache };
    const { fake, store } = setup();
    await store.list('leads');
    expect(cache.map.size).toBe(1);
    // simulate another isolate: memory cleared, edge cache still warm -> 0 Sheets reads
    resetSheetsCaches();
    const reads = fake.requests.reads;
    await store.list('leads');
    expect(fake.requests.reads).toBe(reads);
    const b = new Batch(store);
    b.append('leads', lead('E1'));
    await b.commit();
    expect(cache.map.size).toBe(0);
    expect(cache.deletes).toBeGreaterThan(0);
  });

  it('adds missing header columns (schema migration) in the same write', async () => {
    const { fake, store } = setup();
    const headers = columnsOf('settings').filter((c) => c !== 'updated_at');
    fake.tabs.set('settings', { id: 999, values: [headers] });
    const b = new Batch(store);
    b.append('settings', { key: 'k', value: { a: 1 }, updated_at: 'now' });
    await b.commit();
    const t = fake.tabs.get('settings')!.values;
    expect(t[0]).toContain('updated_at');
    expect(t[1][(t[0] as string[]).indexOf('updated_at')]).toBe('now');
    expect(t[1][(t[0] as string[]).indexOf('value')]).toBe('{"a":1}');
  });

  it('never writes formulas: strings are stored literally', async () => {
    const { fake, store } = setup();
    const b = new Batch(store);
    b.append('leads', lead('F1', { full_name: '=IMPORTXML("http://evil")' }));
    await b.commit();
    const h = fake.tabs.get('leads')!.values[0] as string[];
    expect(fake.tabs.get('leads')!.values[1][h.indexOf('full_name')]).toBe('=IMPORTXML("http://evil")');
  });
});
