/**
 * Product statistics from the orders sheet (deal.items, written by the sheet sync):
 * tiles sold, m² (tiles / tiles_per_m2), tiles per colour, plinthes (Q BANDE), angles (Q PAR COIN),
 * purchase cost at the fixed Mafloor prices, and the clients who bought the biggest surface.
 */
export interface OrderItems {
  tiles: number;
  colors: Record<string, number>;
  plinthes: number;
  angles: number;
  mafloor: number; // "mafloor prix" (already includes the delivery)
  delivery: number;
  price: number; // Prix final
  advance: number;
  ttc?: boolean; // tva column: oui / yes / an amount
  returned?: boolean; // statut livraison "Retour"
}

export interface ProductCosts {
  tile: number; // purchase price of one tile
  tiles_per_m2: number;
  plinthe: number;
  angle: number;
  tiles_per_box: number; // delivery is charged per box
  box_price: number;
  /** Installation by our team, per m²: what the client pays, and what we pay the installers. */
  pose_price_m2?: number;
  pose_cost_m2?: number;
  /** Order sent back (statut livraison "Retour"): what we pay Sapress for the return. */
  return_fee?: number;
}

export const DEFAULT_PRODUCT_COSTS: ProductCosts = { tile: 19.2, tiles_per_m2: 6.25, plinthe: 7, angle: 5, tiles_per_box: 30, box_price: 35, pose_price_m2: 15, pose_cost_m2: 15, return_fee: 25 };

export interface ProductStats {
  orders: number;
  confirmed: number;
  open: number;
  tiles: number;
  m2: number;
  plinthes: number;
  angles: number;
  cost: { tiles: number; plinthes: number; angles: number; total: number };
  sold: number; // Prix final + avance
  mafloor: number; // mafloor prix (with delivery)
  delivery: number;
  profit: number; // sold - mafloor prix
  unknownColorTiles: number;
  colors: { color: string; tiles: number; m2: number; cost: number }[];
  topClients: { lead_code: string; name: string; orders: number; tiles: number; m2: number }[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function productStats(
  deals: { lead_code: string; status: string; items: unknown }[],
  names: (code: string) => string,
  costs: ProductCosts = DEFAULT_PRODUCT_COSTS,
): ProductStats {
  const perM2 = costs.tiles_per_m2 || 6.25;
  const s: ProductStats = {
    orders: 0, confirmed: 0, open: 0, tiles: 0, m2: 0, plinthes: 0, angles: 0,
    cost: { tiles: 0, plinthes: 0, angles: 0, total: 0 }, sold: 0, mafloor: 0, delivery: 0, profit: 0,
    unknownColorTiles: 0, colors: [], topClients: [],
  };
  const colors = new Map<string, number>();
  const clients = new Map<string, { orders: number; tiles: number }>();
  for (const d of deals) {
    const it = d.items as OrderItems | null;
    if (!it || typeof it !== 'object' || !['won', 'open'].includes(d.status)) continue;
    s.orders++;
    if (d.status === 'won') s.confirmed++;
    else s.open++;
    s.tiles += it.tiles || 0;
    s.plinthes += it.plinthes || 0;
    s.angles += it.angles || 0;
    s.sold += (it.price || 0) + (it.advance || 0);
    s.mafloor += it.mafloor || 0;
    s.delivery += it.delivery || 0;
    let colored = 0;
    for (const [c, q] of Object.entries(it.colors ?? {})) {
      colors.set(c, (colors.get(c) ?? 0) + q);
      colored += q;
    }
    s.unknownColorTiles += Math.max((it.tiles || 0) - colored, 0);
    const cl = clients.get(d.lead_code) ?? { orders: 0, tiles: 0 };
    cl.orders++;
    cl.tiles += it.tiles || 0;
    clients.set(d.lead_code, cl);
  }
  s.m2 = r2(s.tiles / perM2);
  s.cost = {
    tiles: r2(s.tiles * costs.tile),
    plinthes: r2(s.plinthes * costs.plinthe),
    angles: r2(s.angles * costs.angle),
    total: r2(s.tiles * costs.tile + s.plinthes * costs.plinthe + s.angles * costs.angle),
  };
  s.sold = r2(s.sold);
  s.mafloor = r2(s.mafloor);
  s.delivery = r2(s.delivery);
  s.profit = r2(s.sold - s.mafloor);
  s.colors = [...colors.entries()]
    .map(([color, tiles]) => ({ color, tiles, m2: r2(tiles / perM2), cost: r2(tiles * costs.tile) }))
    .sort((a, b) => b.tiles - a.tiles);
  s.topClients = [...clients.entries()]
    .map(([lead_code, c]) => ({ lead_code, name: names(lead_code), orders: c.orders, tiles: c.tiles, m2: r2(c.tiles / perM2) }))
    .sort((a, b) => b.tiles - a.tiles)
    .slice(0, 10);
  return s;
}
