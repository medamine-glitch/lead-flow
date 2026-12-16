import { describe, expect, it } from 'vitest';
import { productStats } from '../src/shared/products';
import { pieces } from '../src/server/services/sheetSync';

describe('product stats', () => {
  it('counts pieces in free text', () => {
    expect(pieces('8 m + 8f')).toBe(16);
    expect(pieces('36 + 1 (gratuite wslato mhrsa)')).toBe(37);
    expect(pieces('46 m + 46 f +  (1M +1F gratuit)')).toBe(92);
    expect(pieces('')).toBe(0);
  });

  it('sums tiles, m², colours, costs and top clients', () => {
    const items = (tiles: number, colors: Record<string, number>, extra = {}) => ({ tiles, colors, plinthes: 10, angles: 2, mafloor: 1000, delivery: 50, price: 1200, advance: 100, ...extra });
    const s = productStats(
      [
        { lead_code: 'A', status: 'won', items: items(125, { noir: 100, gris: 25 }) },
        { lead_code: 'B', status: 'open', items: items(25, { gris: 20 }) },
        { lead_code: 'A', status: 'won', items: items(50, { noir: 50 }) },
        { lead_code: 'C', status: 'cancelled', items: items(999, { rouge: 999 }) },
        { lead_code: 'D', status: 'won', items: null },
      ],
      (c) => `client ${c}`,
    );
    expect(s.orders).toBe(3);
    expect(s.tiles).toBe(200);
    expect(s.m2).toBe(32);
    expect(s.colors[0]).toEqual({ color: 'noir', tiles: 150, m2: 24, cost: 2880 });
    expect(s.unknownColorTiles).toBe(5);
    expect(s.cost).toEqual({ tiles: 3840, plinthes: 210, angles: 30, total: 4080 });
    expect(s.profit).toBe(3 * 1300 - 3 * 1000);
    expect(s.topClients[0]).toMatchObject({ name: 'client A', orders: 2, tiles: 175, m2: 28 });
  });
});
