/** Orders entered in the app: colours, tile/m² calculator and Mafloor price. Shared by the server and the web app. */
import { z } from 'zod';
import { DEFAULT_PRODUCT_COSTS, type ProductCosts } from './products';

/** Colour columns of the orders sheet, in sheet order. */
export const TILE_COLORS = ['NOIR', 'GRIS', 'BLEU', 'BLEU CIEL', 'ROUGE', 'JAUNE', 'ORANGE', 'VERT'] as const;
export const ORDER_STATUSES = ['Confirmer', 'En cours'] as const;
export const PAY_MODES = ['Espèces', 'Virement', 'Chèque', 'Carte'] as const;

/** m² of a rectangle in metres. */
export function area(lengthM: number, widthM: number): number {
  return Math.round(Math.max(lengthM, 0) * Math.max(widthM, 0) * 10000) / 10000;
}

/** Tiles needed for a surface: we never sell half a tile, so always round UP (479.2 -> 480). */
export function tilesFor(m2: number, costs: Pick<ProductCosts, 'tiles_per_m2'> = DEFAULT_PRODUCT_COSTS): number {
  const exact = Math.round(m2 * (costs.tiles_per_m2 || 6.25) * 1e6) / 1e6; // drop float noise (e.g. 47.000000001)
  return Math.ceil(exact);
}

/** Side of one tile in metres, from tiles per m² (6.25 per m² -> 0.40 m). */
export function tileSide(costs: Pick<ProductCosts, 'tiles_per_m2'> = DEFAULT_PRODUCT_COSTS): number {
  return Math.round((1 / Math.sqrt(costs.tiles_per_m2 || 6.25)) * 1e6) / 1e6;
}

/**
 * Tiles for one room, laid row by row: each side is divided by the tile side and rounded UP on its own
 * (a cut tile is still a whole tile), then rows × columns. 4.4 m × 5 m with 40 cm tiles:
 * 4.4 / 0.4 = 11, 5 / 0.4 = 12.5 -> 13, so 11 × 13 = 143 tiles = 22.88 m².
 */
export function tilesForRoom(lengthM: number, widthM: number, costs: Pick<ProductCosts, 'tiles_per_m2'> = DEFAULT_PRODUCT_COSTS): { rows: number; cols: number; tiles: number; m2: number } {
  const side = tileSide(costs);
  const count = (m: number) => (m > 0 ? Math.ceil(Math.round((m / side) * 1e6) / 1e6) : 0); // 4.4 / 0.4 = 11.000000000000002 -> 11
  const rows = count(lengthM);
  const cols = count(widthM);
  const tiles = rows * cols;
  return { rows, cols, tiles, m2: Math.round((tiles / (costs.tiles_per_m2 || 6.25)) * 10000) / 10000 };
}

export function tilesOf(colors: Record<string, number>): number {
  return Object.values(colors).reduce((a, n) => a + (Number(n) || 0), 0);
}

/** Delivery is paid per box of tiles_per_box tiles, always rounded UP: 942 tiles = 31.4 -> 32 boxes × 35 dh. */
export function deliveryFor(tiles: number, costs: Pick<ProductCosts, 'tiles_per_box' | 'box_price'> = DEFAULT_PRODUCT_COSTS): { boxes: number; price: number } {
  const per = costs.tiles_per_box || 30;
  const boxes = tiles > 0 ? Math.ceil(Math.round((tiles / per) * 1e6) / 1e6) : 0;
  return { boxes, price: Math.round(boxes * (costs.box_price ?? 35) * 100) / 100 };
}

/** Casablanca deliveries have a variable price: the agent types it (or leaves it blank). */
export function isCasablanca(city: string): boolean {
  const c = (city || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\u0600-\u06ff]/g, '');
  return /^casa/.test(c) || c.includes('darelbeida') || c.includes('daralbaida') || c.includes('البيضاء');
}

/** Installation (pose) by our team: m² from the tiles, client price and team cost per m². */
export function poseFor(tiles: number, costs: ProductCosts = DEFAULT_PRODUCT_COSTS): { m2: number; price: number; cost: number } {
  const m2 = tiles / (costs.tiles_per_m2 || 6.25);
  const r = (v: number) => Math.round(v * 100) / 100;
  return { m2: r(m2), price: r(m2 * (costs.pose_price_m2 ?? 15)), cost: r(m2 * (costs.pose_cost_m2 ?? 15)) };
}

/** Purchase price at Mafloor (products only), and the "mafloor prix" written to the sheet (products + delivery). */
export function mafloorPrice(o: { tiles: number; plinthes: number; angles: number; delivery: number }, costs: ProductCosts = DEFAULT_PRODUCT_COSTS) {
  const products = Math.round((o.tiles * costs.tile + o.plinthes * costs.plinthe + o.angles * costs.angle) * 100) / 100;
  return { products, total: Math.round((products + (o.delivery || 0)) * 100) / 100 };
}

const money = z.number().min(0).max(1e8);
const qty = z.number().int().min(0).max(1e6);

export const orderInputSchema = z.object({
  lead_code: z.string().min(1).max(20),
  order_status: z.enum(ORDER_STATUSES).default('Confirmer'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  full_name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).default(''),
  city: z.string().trim().max(80).default(''),
  address: z.string().trim().max(300).default(''),
  colors: z.record(z.enum(TILE_COLORS), qty).default({}),
  plinthes: qty.default(0),
  angles: qty.default(0),
  mafloor: money,
  delivery: money.default(0),
  prix_final: money,
  avance: money.default(0),
  tva: money.default(0),
  pose: z.boolean().default(false),
  pose_price: money.default(0),
  pose_cost: money.default(0),
  pay_mode: z.string().max(30).default(''),
  ref: z.string().trim().max(60).default(''),
  note: z.string().trim().max(500).default(''),
});
export type OrderInput = z.infer<typeof orderInputSchema>;
