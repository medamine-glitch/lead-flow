/**
 * Supplier (Mafloor) settlement: the supplier collects the "prix final" from the client and pays us our profit.
 * The avance is paid into our own account, so what we ask the supplier = profit - avance ("ask").
 * Profit of one order = prix final - (dalles x tile + plinthes x plinthe + coins x angle + livraison) + avance,
 * minus 20% when the order is TTC (tva column oui / yes / an amount). Unit costs from settings.product_costs.
 * A returned order (statut livraison "Retour") is a loss of the Sapress return fee (25 dh by default).
 * Already paid: settled in the app, or per the orders sheet (above the last black row, or REF "regler") as saved by
 * the sheet sync in KV. Orders are listed oldest first; the ones already paid are in a settlement row.
 */
import { z } from 'zod';
import { newId } from '../../shared/ids';
import { DEFAULT_PRODUCT_COSTS, type OrderItems, type ProductCosts } from '../../shared/products';
import { loadSettings, type AppCtx } from '../context';
import type { SessionUser } from '../env';
import { badRequest, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { SHEET_SETTLED_KEY } from './sheetSync';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface SupplierOrder {
  deal_id: string;
  lead_code: string;
  lead_name: string;
  title: string;
  date: string;
  tiles: number;
  plinthes: number;
  angles: number;
  delivery: number;
  price: number;
  advance: number;
  ttc: boolean;
  returned: boolean;
  tva: number;
  cost: number;
  profit: number;
  /** what the supplier still owes us on this order: profit - avance (the avance is already in our account) */
  ask: number;
  settlement: string | null;
  warning: string;
}

/** Our profit on one order with the given unit costs. */
export function supplierProfit(items: Partial<OrderItems>, costs: ProductCosts) {
  const tiles = Number(items.tiles) || 0, plinthes = Number(items.plinthes) || 0, angles = Number(items.angles) || 0;
  const delivery = Number(items.delivery) || 0, price = Number(items.price) || 0, advance = Number(items.advance) || 0;
  const ttc = !!items.ttc;
  if (items.returned) {
    const fee = costs.return_fee ?? 25;
    return { tiles, plinthes, angles, delivery, price, advance, ttc, returned: true, tva: 0, cost: fee, profit: -fee, ask: -fee };
  }
  const cost = r2(tiles * costs.tile + plinthes * costs.plinthe + angles * costs.angle + delivery);
  const before = price - cost + advance;
  const tva = ttc ? r2(before * 0.2) : 0;
  return { tiles, plinthes, angles, delivery, price, advance, ttc, returned: false, tva, cost, profit: r2(before - tva), ask: r2(before - tva - advance) };
}

export async function supplierView(ctx: AppCtx) {
  await ctx.store.ensureTabs?.(['supplier_settlements']);
  const settings = await loadSettings(ctx);
  const costs = { ...DEFAULT_PRODUCT_COSTS, ...(settings.product_costs ?? {}) };
  const t = await ctx.store.listMany(['deals', 'leads', 'supplier_settlements'] as const);
  const names = new Map(t.leads.map((l) => [l.code, l.full_name || l.phone_e164]));
  const settlements = t.supplier_settlements.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const settledBy = new Map<string, string>();
  const fromSheet = (await ctx.env.KV.get(SHEET_SETTLED_KEY, 'json').catch(() => null)) as { ids: string[] } | null;
  for (const id of fromSheet?.ids ?? []) settledBy.set(id, 'sheet');
  for (const s of settlements) if (!s.cancelled) for (const id of (s.deal_ids as string[]) ?? []) settledBy.set(id, s.id);
  const orders: SupplierOrder[] = t.deals
    .filter((d) => d.items && typeof d.items === 'object' && (d.status === 'won' || (d.status === 'cancelled' && (d.items as Partial<OrderItems>).returned)))
    .map((d) => {
      const p = supplierProfit(d.items as Partial<OrderItems>, costs);
      const warning = p.returned ? 'retour' : !p.price ? 'pas de prix final' : !p.tiles && !p.plinthes && !p.angles ? 'pas de quantite' : p.profit < 0 ? 'profit negatif' : '';
      return { deal_id: d.id, lead_code: d.lead_code, lead_name: names.get(d.lead_code) ?? '', title: d.title, date: d.won_at || d.created_at, ...p, settlement: settledBy.get(d.id) ?? null, warning };
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { costs: { tile: costs.tile, plinthe: costs.plinthe, angle: costs.angle, return_fee: costs.return_fee ?? 25 }, orders, settlements };
}

const settleSchema = z.object({ deal_ids: z.array(z.string().min(1)).min(1).max(2000), note: z.string().max(500).default('') });

export async function settleOrders(ctx: AppCtx, user: SessionUser, raw: unknown) {
  const input = settleSchema.parse(raw);
  const view = await supplierView(ctx);
  const byId = new Map(view.orders.map((o) => [o.deal_id, o]));
  const picked = [...new Set(input.deal_ids)].map((id) => byId.get(id));
  if (picked.some((o) => !o)) throw badRequest('commande introuvable ou non confirmee');
  if (picked.some((o) => o!.settlement)) throw badRequest('une commande est deja reglee');
  const list = picked as SupplierOrder[];
  const b = new Batch(ctx.store);
  const row = b.append('supplier_settlements', {
    id: newId('ss_'), deal_ids: list.map((o) => o.deal_id), orders: list.length,
    sold: r2(list.reduce((a, o) => a + o.price, 0)), cost: r2(list.reduce((a, o) => a + o.cost, 0)), profit: r2(list.reduce((a, o) => a + o.ask, 0)),
    note: input.note, cancelled: false, user_id: user.id, created_at: ctx.now().toISOString(),
  });
  await b.commit();
  return row;
}

export async function cancelSettlement(ctx: AppCtx, id: string) {
  await ctx.store.ensureTabs?.(['supplier_settlements']);
  const s = await ctx.store.get('supplier_settlements', id);
  if (!s) throw notFound('reglement introuvable');
  const b = new Batch(ctx.store);
  b.update('supplier_settlements', id, { cancelled: true });
  await b.commit();
  return { ...s, cancelled: true };
}
