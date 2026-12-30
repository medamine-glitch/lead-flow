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
  it('marks the order TTC when the tva column says oui / yes / an amount', async () => {
    const ttcOf = async (tva: string) => {
      const store = await setup();
      const rows = [OH, ['05/12/2026', 'Asaad', '0669399959', 'Fes', '', '', '260', tva, '7384', '8424', 'Confirmer', 'X1']];
      await syncSheets({ store, ordersClient: fakeClient(rows), ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state: { orders: {}, landing: {} }, now: new Date('2026-12-16T10:00:00Z') });
      return ((await store.list('deals'))[0].items as { ttc?: boolean }).ttc;
    };
    expect(await ttcOf('oui')).toBe(true);
    expect(await ttcOf('Yes')).toBe(true);
    expect(await ttcOf('260')).toBe(true);
    expect(await ttcOf('')).toBe(false);
    expect(await ttcOf('0')).toBe(false);
  });
});

describe('orders products (rules v2)', () => {
  const OH = ['DATE', 'NOM DU CLIENT', 'NUMERO DE TELEPHONE', 'VILLE', 'PLINTHE ET ANGLE', 'QUANTITÉ PAR DALLE', 'MONTANT TOTAL', 'AVANCE', 'pr LIVRAISON', 'tva', 'mafloor prix', 'Prix final', 'STATUT COMMANDE', 'REF', 'Q BANDE', 'Q PAR COIN', 'NOIR', 'GRIS', 'BLEU CIEL'];
  it('splits mafloor prix (which includes livraison), and reads tiles, colours, plinthes and angles', async () => {
    const store = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    const rows = [OH, ['05/12/2026', 'Mohamed', '0699352569', 'Casa', '126', '312', '', '1500', '70', '', '6000', '7340', 'Confirmer', 'R1', '57 m + 57 f (2 gratuit)', '12', '132', '76', '104']];
    const res = await syncSheets({ store, ordersClient: fakeClient(rows), ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state, now: new Date('2026-12-16T10:00:00Z') });
    expect(res.summary).toContain('rules v5');
    expect(state.v).toBe(5);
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

describe('orders sheet history (who changed what)', () => {
  const OH = ['DATE', 'NOM DU CLIENT', 'NUMERO DE TELEPHONE', 'VILLE', 'MONTANT TOTAL', 'AVANCE', 'pr LIVRAISON', 'tva', 'mafloor prix', 'Prix final', 'STATUT COMMANDE', 'REF'];
  const A = ['05/12/2026', 'Asaad', '0669399959', 'Fes', '', '', '260', '', '7384', '8424', 'Confirmer', 'X1'];
  const B = ['06/12/2026', 'Badr', '0661111111', 'Rabat', '', '', '70', '', '900', '1200', 'Confirmer', 'X2'];
  const editors = async () => [{ name: 'Fournisseur', email: 'supplier@example.com' }];
  const setupRun = async () => {
    const store = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    let t = Date.parse('2026-12-16T10:00:00Z');
    const run = (rows: unknown[][]) => {
      t += 5 * 60_000;
      return syncSheets({ store, ordersClient: fakeClient(rows), ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state, now: new Date(t), editors });
    };
    return { store, state, run };
  };

  it('logs new rows, then cell-by-cell edits with who edited, and warns the admins', async () => {
    const { store, run } = await setupRun();
    await run([OH, A, B]);
    let h = await store.list('sheet_changes');
    expect(h.map((x) => x.kind)).toEqual(['added', 'added']);
    await run([OH, A, [...B.slice(0, 8), '1000', '1300', 'Confirmer', 'X2']]);
    h = await store.list('sheet_changes');
    const e = h.find((x) => x.kind === 'edited')!;
    expect(e).toMatchObject({ line: 3, label: 'Badr · X2', editors: [{ name: 'Fournisseur', email: 'supplier@example.com' }] });
    expect(e.changes).toEqual([
      { col: 'mafloor prix', old: '900', new: '1000' },
      { col: 'Prix final', old: '1200', new: '1300' },
    ]);
    // the corrected price reaches the app (regression: edits used to be counted as "no changes")
    const badr = (await store.list('leads')).find((l) => l.full_name === 'Badr')!;
    expect((await store.list('payments')).filter((p) => p.lead_code === badr.code).reduce((a, p) => a + p.amount, 0)).toBe(1300);
    const notes = (await store.list('notifications')).filter((n) => n.kind === 'sheet_changed');
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0].title).toContain('Fournisseur');
    expect(notes[0].body).toBe('Ligne 3 · Badr · X2\nmafloor prix : 900 → 1000\nPrix final : 1200 → 1300');
  });

  it('a changed phone / REF is one edit (not removed + added), and a removed row keeps its old values', async () => {
    const { store, run } = await setupRun();
    await run([OH, A, B]);
    await run([OH, A, [...B.slice(0, 11), 'X2-bis']]);
    let h = (await store.list('sheet_changes')).filter((x) => x.kind !== 'added' || x.detected_at > '2026-12-16T10:05:00Z');
    expect(h.map((x) => x.kind)).toEqual(['edited']);
    expect(h[0].changes).toEqual([{ col: 'REF', old: 'X2', new: 'X2-bis' }]);
    await run([OH, A]);
    h = (await store.list('sheet_changes')).filter((x) => x.kind === 'removed');
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ line: 3, label: 'Badr · X2-bis' });
    expect(h[0].changes).toContainEqual({ col: 'NOM DU CLIENT', old: 'Badr', new: '' });
  });

  it('an existing state without cell snapshots is completed silently (no fake history)', async () => {
    const { store, state, run } = await setupRun();
    await run([OH, A]);
    for (const o of Object.values(state.orders)) delete o.c;
    const before = (await store.list('sheet_changes')).length;
    const r = await run([OH, A]);
    expect(r).toMatchObject({ changed: true, summary: 'no changes (history baseline saved)' });
    expect((await store.list('sheet_changes')).length).toBe(before);
    expect(Object.values(state.orders)[0].c).toMatchObject({ 'NOM DU CLIENT': 'Asaad', REF: 'X1' });
  });
});

describe('orders already paid by the supplier (black rows, REF regler) and returns', () => {
  const OH = ['DATE', 'NOM DU CLIENT', 'NUMERO DE TELEPHONE', 'VILLE', 'QUANTITÉ PAR DALLE', 'AVANCE', 'pr LIVRAISON', 'tva', 'Prix final', 'STATUT COMMANDE', 'REF', 'STATUT  LIVRAISON'];
  it('settles every order above the last black row and those with REF "Régler"; flags Retour', async () => {
    const store = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    const rows = [
      OH,
      ['01/12/2026', 'Ali', '0611111111', 'Casa', '10', '', '35', '', '300', 'Confirmer', 'DM/1', 'Livrer'],
      ['02/12/2026', 'Badr', '0622222222', 'Casa', '10', '', '35', '', '300', 'Confirmer', 'DM/2', 'Livrer'],
      [],
      ['03/12/2026', 'Chama', '0633333333', 'Casa', '10', '', '35', '', '300', 'Confirmer', 'Régler', 'showroom'],
      ['04/12/2026', 'Driss', '0644444444', 'Casa', '10', '', '35', '', '300', 'Confirmer', 'DM/4', 'Retour'],
      ['05/12/2026', 'Ezz', '0655555555', 'Casa', '10', '', '35', '', '300', 'Confirmer', 'DM/5', 'Livrer'],
    ];
    const black = { r: 0, g: 0, b: 0 }, white = { r: 1, g: 1, b: 1 };
    const client = { get: async () => rows, rowBackgrounds: async () => rows.map((_, i) => (i === 3 ? [black, black] : [white, white])) } as unknown as SheetsClient;
    const res = await syncSheets({ store, ordersClient: client, ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state, now: new Date('2026-12-16T10:00:00Z') });
    const deals = await store.list('deals');
    const leads = await store.list('leads');
    const nameOf = (id: string) => leads.find((l) => l.code === deals.find((d) => d.id === id)!.lead_code)!.full_name;
    expect(res.settled!.map(nameOf).sort()).toEqual(['Ali', 'Badr', 'Chama']);
    const driss = deals.find((d) => nameOf(d.id) === 'Driss')!;
    expect((driss.items as { returned?: boolean }).returned).toBe(true);
    // a return is not a sale: no revenue, no product cost, only the Sapress fee
    expect(driss).toMatchObject({ status: 'cancelled', amount: 0 });
    expect((await store.list('payments')).filter((p) => p.deal_id === driss.id).reduce((a, p) => a + p.amount, 0)).toBe(0);
    const exp = (await store.list('expenses')).filter((e) => e.note.includes('DM/4'));
    expect(exp.map((e) => [e.category, e.amount])).toEqual([['delivery', 25]]);
  });
});

describe('orders without name or phone', () => {
  const OH = ['DATE', 'NOM DU CLIENT', 'NUMERO DE TELEPHONE', 'VILLE', 'QUANTITÉ PAR DALLE', 'Prix final', 'STATUT COMMANDE', 'REF'];
  it('imports a dated row with a quantity (showroom sale) but not separator / total rows', async () => {
    const store = await setup();
    const rows = [
      OH,
      ['21/12/2026', '', '', 'casablanca', '60', '1520', 'Confirmer', ''],
      ['', '', '', '', '3273', '', '', 'REGLEER'],
      ['', '', '', '', '', '3502 dh', '', ''],
    ];
    await syncSheets({ store, ordersClient: fakeClient(rows), ordersTab: 'Feuille 1', landingClient: null, landingTab: '', state: { orders: {}, landing: {} }, now: new Date('2026-12-29T10:00:00Z') });
    const deals = await store.list('deals');
    expect(deals).toHaveLength(1);
    expect((deals[0].items as { tiles: number }).tiles).toBe(60);
    expect((await store.get('leads', deals[0].lead_code))!.full_name).toBe('Client sans nom - casablanca');
  });
});
