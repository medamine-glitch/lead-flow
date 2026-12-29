import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import { cancelSettlement, settleOrders, supplierProfit, supplierView } from '../src/server/services/supplier';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { DEFAULT_PRODUCT_COSTS } from '../src/shared/products';
import { SHEET_SETTLED_KEY } from '../src/server/services/sheetSync';
import { testEnv } from './helpers';

const deal = (id: string, day: string, status: string, tiles: number, price: number, extra: Record<string, number> = {}) => ({
  id, lead_code: 'LEAD01', title: `Commande R${id}`, amount: price, status, user_id: 'u', campaign: '', source: '',
  won_at: `${day}T10:00:00Z`, created_at: `${day}T10:00:00Z`, updated_at: '',
  items: { tiles, colors: {}, plinthes: 0, angles: 0, mafloor: 0, delivery: 0, price, advance: 0, ...extra },
});

async function setup() {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2026-12-01T10:00:00Z'), DEMO_USERS);
  b.append('leads', { code: 'LEAD01', full_name: 'Hasan', phone_e164: '+212600000000', stage: 'won', archived: false } as never);
  b.append('deals', deal('d2', '2026-12-10', 'won', 200, 6000, { plinthes: 10, angles: 4, delivery: 150 }) as never);
  b.append('deals', deal('d1', '2026-12-01', 'won', 100, 3000) as never);
  b.append('deals', deal('d3', '2026-12-20', 'won', 50, 1500) as never);
  b.append('deals', deal('d4', '2026-12-21', 'open', 50, 1500) as never);
  b.append('deals', { ...deal('d5', '2026-12-22', 'cancelled', 50, 1500), items: { ...deal('d5', '2026-12-22', 'cancelled', 50, 1500).items, returned: true } } as never);
  await b.commit();
  const admin = (await store.list('users')).find((u) => u.role === 'admin')!;
  const ctx = { store, env: testEnv(), now: () => new Date('2026-12-29T10:00:00Z'), waitUntil: () => {} } as unknown as AppCtx;
  return { ctx, user: { id: admin.id, role: 'admin' as const, name: admin.name, email: admin.email, sv: admin.session_version } };
}

describe('supplier settlement', () => {
  it('profit = prix final - (dalles x 19.2 + plinthes x 7 + coins x 5 + livraison) + avance, -20% if TTC', () => {
    expect(supplierProfit({ tiles: 200, plinthes: 10, angles: 4, delivery: 150, price: 6000 }, DEFAULT_PRODUCT_COSTS)).toMatchObject({ cost: 3840 + 70 + 20 + 150, profit: 1920 });
    expect(supplierProfit({ tiles: 200, plinthes: 10, angles: 4, delivery: 150, price: 6000, advance: 80 }, DEFAULT_PRODUCT_COSTS)).toMatchObject({ profit: 2000, tva: 0, ask: 1920 });
    expect(supplierProfit({ tiles: 200, plinthes: 10, angles: 4, delivery: 150, price: 6000, advance: 80, ttc: true }, DEFAULT_PRODUCT_COSTS)).toMatchObject({ profit: 1600, tva: 400, ask: 1520 });
  });

  it('a returned order costs the Sapress fee (25 dh)', () => {
    expect(supplierProfit({ tiles: 200, price: 6000, advance: 500, returned: true }, DEFAULT_PRODUCT_COSTS)).toMatchObject({ profit: -25, returned: true });
  });

  it('orders the sheet marks as paid are settled', async () => {
    const { ctx } = await setup();
    await ctx.env.KV.put(SHEET_SETTLED_KEY, JSON.stringify({ ids: ['d1', 'd2'], at: '' }));
    const v = await supplierView(ctx);
    expect(v.orders.map((o) => [o.deal_id, o.settlement])).toEqual([['d1', 'sheet'], ['d2', 'sheet'], ['d3', null], ['d5', null]]);
  });

  it('lists confirmed orders oldest first, settles them and can undo', async () => {
    const { ctx, user } = await setup();
    let v = await supplierView(ctx);
    expect(v.orders.map((o) => o.deal_id)).toEqual(['d1', 'd2', 'd3', 'd5']);
    expect(v.orders[3].profit).toBe(-25);
    expect(v.orders[0].profit).toBe(3000 - 1920);
    const s = await settleOrders(ctx, user, { deal_ids: ['d1', 'd2'], note: 'espèces' });
    expect(s.profit).toBe(1080 + 1920);
    v = await supplierView(ctx);
    expect(v.orders.filter((o) => !o.settlement).map((o) => o.deal_id)).toEqual(['d3', 'd5']);
    await expect(settleOrders(ctx, user, { deal_ids: ['d2'] })).rejects.toThrow(/deja reglee/);
    await expect(settleOrders(ctx, user, { deal_ids: ['d4'] })).rejects.toThrow(/non confirmee/);
    await cancelSettlement(ctx, s.id);
    v = await supplierView(ctx);
    expect(v.orders.every((o) => !o.settlement)).toBe(true);
  });
});
