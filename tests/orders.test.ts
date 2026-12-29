import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import type { SheetsClient } from '../src/server/google/sheets';
import { approveOrder, createOrder, listOrders, rejectOrder, sheetRow, updateOrder } from '../src/server/services/orders';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { area, isCasablanca, poseFor, mafloorPrice, tileSide, tilesFor, tilesForRoom } from '../src/shared/orders';
import { testEnv } from './helpers';

const HEADER = ['DATE', 'NOM DU CLIENT', 'NUMERO DE TELEPHONE', 'VILLE', 'ADRESSE DU CLIENT', 'PLINTHE ET ANGLE ', 'QUANTITÉ PAR DALLE', 'MONTANT TOTAL', 'AVANCE', 'pr  LIVRAISON', 'tva', 'mafloor prix', 'Prix final', 'STATUT COMMANDE', 'MODE PAIEMENT', 'IMPRIMMER', 'REF', 'STATUT  LIVRAISON', 'pay sapress', '', 'Q BANDE', 'Q PAR COIN', 'NOIR', 'GRIS', 'BLEU', 'ROUGE', 'JAUNE', 'ORANGE', 'VERT', 'BLEU CIEL'];

describe('calculator', () => {
  it('rounds tiles UP, never half a tile', () => {
    expect(area(8, 6)).toBe(48);
    expect(tilesFor(48)).toBe(300);
    expect(tilesFor(76.75)).toBe(480); // 479.6875 -> 480
    expect(tilesFor(0.16)).toBe(1); // exactly one tile, no float noise
    expect(tilesFor(0)).toBe(0);
  });
  it('prices at Mafloor', () => {
    expect(mafloorPrice({ tiles: 100, plinthes: 10, angles: 2, delivery: 35 })).toEqual({ products: 1920 + 70 + 10, total: 2035 });
  });
});

async function setup() {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2026-12-01T10:00:00Z'), DEMO_USERS);
  b.append('leads', { code: 'LEAD01', full_name: 'Hasan', phone_e164: '+212655952292', city: 'Fes', stage: 'follow_up', archived: false, assigned_to: '' } as never);
  await b.commit();
  const users = await store.list('users');
  const as = (role: string) => { const u = users.find((x) => x.role === role)!; return { id: u.id, role: u.role as 'admin' | 'agent', name: u.name, email: u.email, sv: u.session_version }; };
  const ctx = { store, env: testEnv(), now: () => new Date('2026-12-22T10:00:00Z'), waitUntil: () => {} } as unknown as AppCtx;
  return { store, ctx, admin: as('admin'), agent: as('agent') };
}

const input = { lead_code: 'LEAD01', date: '2026-12-22', full_name: 'Hasan', phone: '+212655952292', city: 'Fes', colors: { NOIR: 200, GRIS: 100 }, plinthes: 20, angles: 4, delivery: 35, mafloor: 6015, prix_final: 7500, avance: 500 };

describe('orders', () => {
  it('an agent creates a pending order; nothing is written to the orders sheet', async () => {
    const { ctx, store, agent } = await setup();
    const o = await createOrder(ctx, agent, input);
    expect(o).toMatchObject({ status: 'pending', tiles: 300, order_status: 'Confirmer', created_by: agent.id });
    expect((await store.list('notes')).some((n) => n.lead_code === 'LEAD01' && n.body.includes('à valider'))).toBe(true);
    expect((await listOrders(ctx, agent)).map((x) => x.id)).toEqual([o.id]);
  });

  it('refuses an empty order', async () => {
    const { ctx, agent } = await setup();
    await expect(createOrder(ctx, agent, { ...input, colors: {}, plinthes: 0, angles: 0 })).rejects.toThrow();
  });

  it('approval appends exactly one row with the sheet columns, then the order is locked', async () => {
    const { ctx, admin, agent } = await setup();
    const o = await createOrder(ctx, agent, input);
    await updateOrder(ctx, agent, o.id, { ...input, prix_final: 7600 });
    const calls: unknown[][] = [];
    const fake = {
      get: async () => [HEADER],
      metadata: async () => ({ sheets: [{ properties: { sheetId: 7, title: 'Feuille 1' } }] }),
      batchUpdate: async (r: unknown[]) => { calls.push(r); return {}; },
    } as unknown as SheetsClient;
    const done = await approveOrder(ctx, admin, o.id, { client: fake, tab: 'Feuille 1' });
    expect(done.status).toBe('approved');
    expect(calls).toHaveLength(1);
    const req = (calls[0][0] as { appendCells: { sheetId: number; rows: { values: { userEnteredValue?: Record<string, unknown> }[] }[] } }).appendCells;
    expect(req.sheetId).toBe(7);
    const cells = req.rows[0].values.map((v) => (v.userEnteredValue ? Object.values(v.userEnteredValue)[0] : ''));
    const col = (h: string) => cells[HEADER.indexOf(h)];
    expect(col('DATE')).toBe('22/12/2026');
    expect(col('NUMERO DE TELEPHONE')).toBe('0655952292');
    expect(col('QUANTITÉ PAR DALLE')).toBe(300);
    expect(col('Prix final')).toBe(7600);
    expect(col('NOIR')).toBe(200);
    expect(col('Q BANDE')).toBe(20);
    expect(col('PLINTHE ET ANGLE ')).toBe(24);
    expect(col('STATUT COMMANDE')).toBe('Confirmer');
    await expect(updateOrder(ctx, agent, o.id, input)).rejects.toThrow(/approved/);
    await expect(rejectOrder(ctx, admin, o.id, '')).rejects.toThrow(/approved/);
  });

  it('maps unknown header columns to empty cells', () => {
    const row = sheetRow(['X', 'NOM DU CLIENT'], { full_name: 'A', date: '2026-01-02', phone: '', colors: {}, plinthes: 0, angles: 0 } as never);
    expect(row).toEqual(['', 'A']);
  });
});

describe('delivery by box', () => {
  it('charges 35 dh per started box of 30 tiles', async () => {
    const { deliveryFor } = await import('../src/shared/orders');
    expect(deliveryFor(942)).toEqual({ boxes: 32, price: 1120 }); // 31.4 boxes -> 32
    expect(deliveryFor(30)).toEqual({ boxes: 1, price: 35 });
    expect(deliveryFor(31)).toEqual({ boxes: 2, price: 70 });
    expect(deliveryFor(0)).toEqual({ boxes: 0, price: 0 });
  });
});

describe('Casablanca delivery', () => {
  it('recognises Casablanca spellings', () => {
    for (const c of ['Casablanca', 'casa', 'CASA ', 'Casablanca - Maarif', 'Dar El Beida', 'الدار البيضاء']) expect(isCasablanca(c)).toBe(true);
    for (const c of ['Rabat', 'Meknès', '', 'Mohammedia']) expect(isCasablanca(c)).toBe(false);
  });
});

describe('pose by our team', () => {
  it('prices pose per m2 and adds it to PRIX FINAL / MAFLOOR PRIX in the sheet row', () => {
    expect(poseFor(250)).toEqual({ m2: 40, price: 600, cost: 600 });
    const header = ['DATE', 'PRIX FINAL', 'MAFLOOR PRIX'];
    const base = { date: '2026-12-22', colors: {}, phone: '', prix_final: 5000, mafloor: 3000, tva: 0 } as never as Parameters<typeof sheetRow>[1];
    expect(sheetRow(header, { ...base, pose: true, pose_price: 600, pose_cost: 450 })).toEqual(['22/12/2026', 5600, 3450]);
    expect(sheetRow(header, { ...base, pose: false, pose_price: 600, pose_cost: 450 })).toEqual(['22/12/2026', 5000, 3000]);
  });
});

describe('tiles for a room (row by row, each side rounded up)', () => {
  it('4.4 m × 5 m with 40 cm tiles = 11 × 13 = 143 tiles = 22.88 m²', () => {
    expect(tileSide()).toBe(0.4);
    expect(tilesForRoom(4.4, 5)).toEqual({ rows: 11, cols: 13, tiles: 143, m2: 22.88 });
  });
  it('exact sides are not rounded up by float noise', () => {
    expect(tilesForRoom(4.4, 4.4).tiles).toBe(121); // 4.4 / 0.4 = 11.000000000000002 in JS
    expect(tilesForRoom(1.2, 0.8)).toMatchObject({ rows: 3, cols: 2, tiles: 6 });
  });
  it('any part of a tile counts as a whole tile; empty side = 0', () => {
    expect(tilesForRoom(4.41, 5).rows).toBe(12);
    expect(tilesForRoom(0, 5).tiles).toBe(0);
  });
});

describe('quotes (devis)', () => {
  it('numbers quotes N-YEAR in order and notes them on the client card', async () => {
    const { store, ctx, agent } = await setup();
    const { issueQuote } = await import('../src/server/services/orders');
    const b = new Batch(store);
    if ((await store.list('settings')).some((r) => r.key === 'quote_seq')) b.update('settings', 'quote_seq', { value: 340 });
    else b.append('settings', { key: 'quote_seq', value: 340, updated_at: '' });
    await b.commit();
    const first = await issueQuote(ctx, agent, { lead_code: 'LEAD01', client: 'Hasan', total: 13748, mode: 'TTC', summary: '600 dalles' });
    expect(first.number).toBe('341-2026');
    expect((await issueQuote(ctx, agent, { total: 100, mode: 'HT' })).number).toBe('342-2026');
    const notes = (await store.list('notes')).filter((n) => n.lead_code === 'LEAD01' && n.body.startsWith('Devis'));
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toMatch(/^Devis N° 341-2026 : 13\s748 MAD TTC \(600 dalles\)$/);
  });
});

describe('quote totals', () => {
  it('adds TVA only for TTC', async () => {
    const { quoteTotals, amount } = await import('../src/shared/quote');
    const lines = [{ desc: 'Dalles', qty: 600, unit: 'Dalle', price: 22.08 }, { desc: 'Frais de Livraison', qty: 1, unit: 'U', price: 500 }];
    expect(quoteTotals(lines, 'HT', 20)).toEqual({ ht: 13748, tva: 0, ttc: 13748, toPay: 13748 });
    expect(quoteTotals(lines, 'TTC', 20)).toEqual({ ht: 13748, tva: 2749.6, ttc: 16497.6, toPay: 16497.6 });
    expect(amount(13748)).toBe('13 748,00');
  });
});
