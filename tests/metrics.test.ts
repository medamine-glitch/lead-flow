import { describe, expect, it } from 'vitest';
import { buildDailyStats, byCampaign, kpis, outstandingBalance, pctChange, previousRange, safeDiv } from '../src/shared/metrics';
import type { CallLog, DailyStat, Deal, Expense, Lead, Payment } from '../src/shared/types';
import { emptyRow } from '../src/shared/tabs';

const TZ = 'Africa/Casablanca';
const lead = (code: string, source: string, campaign: string, created: string): Lead => ({ ...emptyRow('leads'), code, source, campaign, created_at: created });

describe('safe ratios', () => {
  it('never divides by zero', () => {
    expect(safeDiv(1, 0)).toBeNull();
    expect(safeDiv(0, 0)).toBeNull();
    expect(safeDiv(3, 4)).toBe(0.75);
    expect(pctChange(10, 0)).toBeNull();
    expect(pctChange(15, 10)).toBe(50);
    expect(pctChange(null, 5)).toBeNull();
  });

  it('kpis with an empty period are null, not NaN/Infinity', () => {
    const k = kpis([]);
    expect(k).toMatchObject({ leads: 0, clickToMessageRate: null, contactRate: null, conversionRate: null, cac: null, roas: null, roi: null, costPerLead: null, avgDealValue: null, netProfit: 0 });
  });
});

describe('buildDailyStats + kpis', () => {
  const leads = [
    lead('A', 'whatsapp', 'promo', '2025-01-10T10:00:00Z'),
    lead('B', 'whatsapp', 'promo', '2025-01-10T23:30:00Z'), // 00:30 local on the 11th
    lead('C', 'form', 'promo', '2025-01-10T12:00:00Z'),
    lead('D', 'manual', '', '2025-01-10T12:00:00Z'),
  ];
  const calls: CallLog[] = [
    { id: '1', lead_code: 'A', user_id: 'u', outcome: 'no_answer', note: '', next_followup_at: '', created_at: '2025-01-10T11:00:00Z' },
    { id: '2', lead_code: 'A', user_id: 'u', outcome: 'interested', note: '', next_followup_at: '', created_at: '2025-01-10T15:00:00Z' },
    { id: '3', lead_code: 'C', user_id: 'u', outcome: 'became_client', note: '', next_followup_at: '', created_at: '2025-01-10T15:00:00Z' },
  ];
  const deals: Deal[] = [{ id: 'd1', lead_code: 'C', title: '', amount: 5000, status: 'won', user_id: 'u', campaign: 'promo', source: 'form', won_at: '2025-01-10T15:00:00Z', created_at: '', updated_at: '', items: null }];
  const payments: Payment[] = [{ id: 'p1', deal_id: 'd1', lead_code: 'C', amount: 2000, method: 'cash', paid_at: '2025-01-10T15:00:00Z', note: '', user_id: 'u', created_at: '' }];
  const expenses: Expense[] = [
    { id: 'e1', category: 'ads', amount: 1000, campaign: 'promo', date: '2025-01-10', note: '', user_id: 'u', created_at: '' },
    { id: 'e2', category: 'rent', amount: 500, campaign: '', date: '2025-01-10', note: '', user_id: 'u', created_at: '' },
  ];
  const rows = buildDailyStats({ leads, callLogs: calls, deals, payments, expenses, clicks: { '2025-01-10|promo': 20 } }, TZ) as DailyStat[];

  it('aggregates per local day and campaign', () => {
    const promo10 = rows.find((r) => r.id === '2025-01-10|promo')!;
    expect(promo10).toMatchObject({ clicks: 20, wa_leads: 1, form_leads: 1, calls: 3, contacts: 2, won: 1, booked: 5000, revenue: 2000, ad_spend: 1000, expenses: 1000 });
    expect(rows.find((r) => r.id === '2025-01-11|promo')!.wa_leads).toBe(1); // timezone boundary
    expect(rows.find((r) => r.id === '2025-01-10|(none)')).toMatchObject({ manual_leads: 1, expenses: 500, ad_spend: 0 });
  });

  it('computes the documented formulas', () => {
    const k = kpis(rows);
    expect(k.leads).toBe(4);
    expect(k.clickToMessageRate).toBeCloseTo(2 / 20);
    expect(k.contactRate).toBeCloseTo(2 / 3);
    expect(k.conversionRate).toBeCloseTo(1 / 4);
    expect(k.netProfit).toBe(2000 - 1500);
    expect(k.costPerLead).toBeCloseTo(1000 / 4);
    expect(k.cac).toBe(1000);
    expect(k.roas).toBe(2);
    expect(k.roi).toBe(1);
    expect(k.avgDealValue).toBe(5000);
    const c = byCampaign(rows);
    expect(c[0].key).toBe('promo');
    expect(c[0].roas).toBe(2);
  });

  it('outstanding balance and previous range', () => {
    expect(outstandingBalance(deals, payments)).toBe(3000);
    expect(previousRange('2025-01-08', '2025-01-14')).toEqual({ from: '2025-01-01', to: '2025-01-07' });
  });
});
