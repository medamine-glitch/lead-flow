/**
 * Metric formulas. Documented in docs/metrics.md. Every ratio goes through safeDiv:
 * a zero denominator yields null (rendered as "–"), never Infinity/NaN.
 */
import { dayKey } from './time';
import type { CallLog, DailyStat, Deal, Expense, Lead, Payment } from './types';

export function safeDiv(a: number, b: number): number | null {
  if (!b || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a / b;
}

/** Relative change in %, null when previous is 0. */
export function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null) return null;
  if (prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

export const NO_CAMPAIGN = '(none)';
const NON_CONTACT_OUTCOMES = new Set(['no_answer', 'wrong_number']);

export function statId(date: string, campaign: string): string {
  return `${date}|${campaign || NO_CAMPAIGN}`;
}

export interface DailyInputs {
  leads: Lead[];
  callLogs: CallLog[];
  deals: Deal[];
  payments: Payment[];
  expenses: Expense[];
  /** click counts keyed by statId(date, campaign) */
  clicks: Record<string, number>;
}

type Acc = Omit<DailyStat, 'updated_at'>;

/**
 * Aggregate raw tabs into one row per (day, campaign).
 * @param onlyDates when given, only these days are produced (incremental recompute)
 */
export function buildDailyStats(input: DailyInputs, tz: string, onlyDates?: Set<string>): Acc[] {
  const map = new Map<string, Acc>();
  const leadCampaign = new Map<string, string>();
  for (const l of input.leads) leadCampaign.set(l.code, l.campaign || NO_CAMPAIGN);

  const get = (date: string, campaign: string): Acc | null => {
    if (onlyDates && !onlyDates.has(date)) return null;
    const c = campaign || NO_CAMPAIGN;
    const id = statId(date, c);
    let r = map.get(id);
    if (!r) {
      r = { id, date, campaign: c, clicks: 0, wa_leads: 0, form_leads: 0, manual_leads: 0, calls: 0, contacts: 0, won: 0, revenue: 0, booked: 0, expenses: 0, ad_spend: 0 };
      map.set(id, r);
    }
    return r;
  };

  for (const [id, n] of Object.entries(input.clicks)) {
    const [date, campaign] = id.split('|');
    const r = get(date, campaign === NO_CAMPAIGN ? '' : campaign);
    if (r) r.clicks += n;
  }
  for (const l of input.leads) {
    if (!l.created_at) continue;
    const r = get(dayKey(l.created_at, tz), l.campaign);
    if (!r) continue;
    if (l.source === 'whatsapp') r.wa_leads++;
    else if (l.source === 'form') r.form_leads++;
    else r.manual_leads++;
  }
  for (const c of input.callLogs) {
    const r = get(dayKey(c.created_at, tz), leadCampaign.get(c.lead_code) ?? '');
    if (!r) continue;
    r.calls++;
    if (!NON_CONTACT_OUTCOMES.has(c.outcome)) r.contacts++;
  }
  for (const d of input.deals) {
    if (d.status !== 'won' || !d.won_at) continue;
    const r = get(dayKey(d.won_at, tz), d.campaign || leadCampaign.get(d.lead_code) || '');
    if (!r) continue;
    r.won++;
    r.booked += d.amount;
  }
  for (const p of input.payments) {
    const r = get(dayKey(p.paid_at || p.created_at, tz), leadCampaign.get(p.lead_code) ?? '');
    if (r) r.revenue += p.amount;
  }
  for (const e of input.expenses) {
    const r = get(e.date || dayKey(e.created_at, tz), e.campaign);
    if (!r) continue;
    r.expenses += e.amount;
    if (e.category === 'ads') r.ad_spend += e.amount;
  }
  return [...map.values()].map((r) => ({ ...r, revenue: round2(r.revenue), booked: round2(r.booked), expenses: round2(r.expenses), ad_spend: round2(r.ad_spend) }));
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface Totals {
  clicks: number;
  waLeads: number;
  formLeads: number;
  manualLeads: number;
  leads: number;
  calls: number;
  contacts: number;
  won: number;
  revenue: number;
  booked: number;
  expenses: number;
  adSpend: number;
}

export interface Kpis extends Totals {
  clickToMessageRate: number | null;
  contactRate: number | null;
  conversionRate: number | null;
  netProfit: number;
  avgDealValue: number | null;
  costPerLead: number | null;
  cac: number | null;
  roas: number | null;
  roi: number | null;
}

export function totals(rows: Pick<DailyStat, 'clicks' | 'wa_leads' | 'form_leads' | 'manual_leads' | 'calls' | 'contacts' | 'won' | 'revenue' | 'booked' | 'expenses' | 'ad_spend'>[]): Totals {
  const t: Totals = { clicks: 0, waLeads: 0, formLeads: 0, manualLeads: 0, leads: 0, calls: 0, contacts: 0, won: 0, revenue: 0, booked: 0, expenses: 0, adSpend: 0 };
  for (const r of rows) {
    t.clicks += r.clicks;
    t.waLeads += r.wa_leads;
    t.formLeads += r.form_leads;
    t.manualLeads += r.manual_leads;
    t.calls += r.calls;
    t.contacts += r.contacts;
    t.won += r.won;
    t.revenue += r.revenue;
    t.booked += r.booked;
    t.expenses += r.expenses;
    t.adSpend += r.ad_spend;
  }
  t.leads = t.waLeads + t.formLeads + t.manualLeads;
  t.revenue = round2(t.revenue);
  t.booked = round2(t.booked);
  t.expenses = round2(t.expenses);
  t.adSpend = round2(t.adSpend);
  return t;
}

export function kpis(rows: Parameters<typeof totals>[0]): Kpis {
  const t = totals(rows);
  return {
    ...t,
    clickToMessageRate: safeDiv(t.waLeads, t.clicks),
    contactRate: safeDiv(t.contacts, t.calls),
    conversionRate: safeDiv(t.won, t.leads),
    netProfit: round2(t.revenue - t.expenses),
    avgDealValue: safeDiv(t.booked, t.won),
    costPerLead: safeDiv(t.adSpend, t.leads),
    cac: safeDiv(t.adSpend, t.won),
    roas: safeDiv(t.revenue, t.adSpend),
    roi: safeDiv(t.revenue - t.adSpend, t.adSpend),
  };
}

export interface GroupMetrics extends Kpis {
  key: string;
}

/** Per-campaign table (ROI / ROAS / CAC per campaign). */
export function byCampaign(rows: DailyStat[]): GroupMetrics[] {
  const groups = new Map<string, DailyStat[]>();
  for (const r of rows) {
    const k = r.campaign || NO_CAMPAIGN;
    const arr = groups.get(k) ?? [];
    arr.push(r);
    groups.set(k, arr);
  }
  return [...groups.entries()].map(([key, rs]) => ({ key, ...kpis(rs) })).sort((a, b) => b.revenue - a.revenue || b.leads - a.leads);
}

/** Outstanding balance = sum over won deals of max(0, amount - payments for that deal). */
export function outstandingBalance(deals: Deal[], payments: Payment[]): number {
  const paid = new Map<string, number>();
  for (const p of payments) paid.set(p.deal_id, (paid.get(p.deal_id) ?? 0) + p.amount);
  let total = 0;
  for (const d of deals) {
    if (d.status !== 'won') continue;
    total += Math.max(0, d.amount - (paid.get(d.id) ?? 0));
  }
  return round2(total);
}

/** Previous period of the same length, ending the day before `from`. */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const f = Date.parse(from + 'T00:00:00Z');
  const t = Date.parse(to + 'T00:00:00Z');
  const len = Math.round((t - f) / 86_400_000) + 1;
  const pTo = new Date(f - 86_400_000);
  const pFrom = new Date(f - len * 86_400_000);
  return { from: pFrom.toISOString().slice(0, 10), to: pTo.toISOString().slice(0, 10) };
}

export function inRange(date: string, from: string, to: string): boolean {
  return date >= from && date <= to;
}
