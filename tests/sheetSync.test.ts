import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { tasksForMinute } from '../src/server/cron';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import type { SheetsClient } from '../src/server/google/sheets';
import { runSheetSync, sheetSyncConfigured, syncSheets, type SyncState } from '../src/server/services/sheetSync';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

/** Fake Sheets client returning fixed rows for any range. */
const fakeClient = (rows: unknown[][]) => ({ get: async () => rows }) as unknown as SheetsClient;

async function setup() {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2026-12-01T10:00:00Z'), DEMO_USERS);
  await b.commit();
  return store;
}

const HEADER = ['Date', 'Name', 'Phone', 'City', 'Address', 'Activity', 'Tiles', 'm2', 'Price', 'Spaces', 'Detail', 'Theme', 'Status', 'Notes'];

describe('sheet sync', () => {
  it('imports website form rows once, then only applies changes', async () => {
    const store = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    const rows = [HEADER, ['16/12/2026', 'Issam', '0612345678', 'Agadir', '', 'Maison', '', '30', '', '', '', '', '', '']];
    const run = (r: unknown[][]) => syncSheets({ store, ordersClient: null, ordersTab: '', landingClient: fakeClient(r), landingTab: 'Sheet1', state, now: new Date('2026-12-16T10:00:00Z') });

    const first = await run(rows);
    expect(first.changed).toBe(true);
    let leads = (await store.list('leads')).filter((l) => l.source === 'form');
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ full_name: 'Issam', phone_e164: '+212612345678', stage: 'new' });
    expect(leads[0].created_at.slice(0, 10)).toBe('2026-12-16');

    const again = await run(rows);
    expect(again).toMatchObject({ changed: false, summary: 'no changes' });
    expect((await store.list('leads')).filter((l) => l.source === 'form')).toHaveLength(1);

    const edited = [HEADER, [...rows[1].slice(0, 12), 'waiting', '']];
    await run(edited);
    leads = (await store.list('leads')).filter((l) => l.source === 'form');
    expect(leads).toHaveLength(1);
    expect(leads[0].stage).toBe('follow_up');
  });

  it('runs every 5 minutes, off the reminders minute', () => {
    expect(tasksForMinute(new Date('2025-01-15T10:02:00Z'))).toEqual(['flush', 'sync']);
    expect(tasksForMinute(new Date('2025-01-15T10:05:00Z'))).not.toContain('sync');
  });

  it('is off unless configured, and refuses to run without a saved state (no duplicate import)', async () => {
    expect(sheetSyncConfigured(testEnv())).toBe(false);
    const env = testEnv({ STORE_DRIVER: 'sheets', GOOGLE_SHEET_ID: 'crm', SYNC_LANDING_SHEET: 'landing', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@x', GOOGLE_PRIVATE_KEY: 'k' });
    expect(sheetSyncConfigured(env)).toBe(true);
    const ctx: AppCtx = { env, store: await setup(), now: () => new Date(), waitUntil: () => {} };
    await expect(runSheetSync(ctx)).rejects.toThrow(/no sync state/);
  });
});

describe('orders TVA', () => {
  const OH = ['DATE', 'NOM DU CLIENT', 'NUMERO DE TELEPHONE', 'VILLE', 'MONTANT TOTAL', 'AVANCE', 'pr LIVRAISON', 'tva', 'mafloor prix', 'Prix final', 'STATUT COMMANDE', 'REF'];
  const run = async (tva: string) => {
    const store = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    const rows = [OH, ['05/12/2026', 'Asaad', '0669399959', 'Fes', '', '', '260', tva, '7384', '8424', 'Confirmer', 'X1']];
    await syncSheets({ store, ordersClient: fakeClient(rows), ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state, now: new Date('2026-12-16T10:00:00Z') });
    return (await store.list('expenses')).filter((e) => e.category === 'tva').reduce((a, e) => a + e.amount, 0);
  };
  it('uses the amount written in the tva column', async () => expect(await run('260')).toBe(260));
  it('"oui" or any text is ignored (only a number counts)', async () => expect(await run('oui')).toBe(0));
  it('empty or 0 means no TVA', async () => expect(await run('0')).toBe(0));
});

describe('orders products (rules v2)', () => {
  const OH = ['DATE', 'NOM DU CLIENT', 'NUMERO DE TELEPHONE', 'VILLE', 'PLINTHE ET ANGLE', 'QUANTITÉ PAR DALLE', 'MONTANT TOTAL', 'AVANCE', 'pr LIVRAISON', 'tva', 'mafloor prix', 'Prix final', 'STATUT COMMANDE', 'REF', 'Q BANDE', 'Q PAR COIN', 'NOIR', 'GRIS', 'BLEU CIEL'];
  it('splits mafloor prix (which includes livraison), and reads tiles, colours, plinthes and angles', async () => {
    const store = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    const rows = [OH, ['05/12/2026', 'Mohamed', '0699352569', 'Casa', '126', '312', '', '1500', '70', '', '6000', '7340', 'Confirmer', 'R1', '57 m + 57 f (2 gratuit)', '12', '132', '76', '104']];
    const res = await syncSheets({ store, ordersClient: fakeClient(rows), ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state, now: new Date('2026-12-16T10:00:00Z') });
    expect(res.summary).toContain('rules v2');
    expect(state.v).toBe(2);
    const exp = await store.list('expenses');
    const sum = (cat: string) => exp.filter((e) => e.category === cat).reduce((a, e) => a + e.amount, 0);
    expect(sum('mafloor')).toBe(5930);
    expect(sum('delivery')).toBe(70);
    const deal = (await store.list('deals'))[0];
    expect(deal.items).toMatchObject({ tiles: 312, plinthes: 114, angles: 12, colors: { noir: 132, gris: 76, 'bleu ciel': 104 } });
  });

  it('upgrading an old state recomputes orders without adding notes', async () => {
    const store = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    const rows = [OH, ['05/12/2026', 'Hasan', '0655952292', 'Fes', '', '12', '', '', '35', '', '275', '324', 'Confirmer', 'R2', '', '', '', '12', '']];
    const go = () => syncSheets({ store, ordersClient: fakeClient(rows), ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state, now: new Date('2026-12-16T10:00:00Z') });
    await go();
    state.v = 1; // pretend it was written by the old rules (full mafloor booked)
    for (const o of Object.values(state.orders)) o.exp.mafloor = 275;
    const notes = (await store.list('notes')).length;
    await go();
    expect((await store.list('notes')).length).toBe(notes);
    expect(Object.values(state.orders)[0].exp.mafloor).toBe(240); // 275 mafloor prix - 35 livraison
    const fix = (await store.list('expenses')).find((e) => e.amount < 0);
    expect(fix).toMatchObject({ category: 'mafloor', amount: -35, date: '2026-12-05' }); // correction on the order's date
  });
});
