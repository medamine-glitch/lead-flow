/**
 * Meta Ads spend sync (optional: needs META_ADS_ACCOUNT_ID + a token with `ads_read`).
 *
 * Pulls daily spend per ad from the Marketing API Insights endpoint for the last few days (Meta keeps
 * adjusting recent numbers), sums it per (day, campaign) and writes it to the append-only `expenses`
 * tab as category "ads". Because expenses are append-only, a change is written as a DELTA row: the sync
 * is idempotent (running it twice writes nothing the second time) and the sheet stays an audit trail.
 *
 * Campaign key = a CRM campaign whose utm_campaign equals the Meta campaign name or id, else the Meta
 * campaign name (matches the recommended `utm_campaign={{campaign.name}}` URL parameter).
 *
 * It also stores an ad_id -> campaign key map in KV so Click-to-WhatsApp leads (whose referral only
 * carries the ad id) are attributed to the same campaign key as the spend.
 */
import { newId } from '../../shared/ids';
import { addMinutes, dayKey } from '../../shared/time';
import { loadSettings, type AppCtx } from '../context';
import type { Env } from '../env';
import { Batch } from '../store/Store';

export const META_SYNC_NOTE = 'meta-sync';
const AD_MAP_KEY = 'meta:admap';
/** Set once the full history has been imported; until then the scheduled sync looks back HISTORY_DAYS. */
export const BACKFILL_KEY = 'meta:backfill:v1';
const HISTORY_DAYS = 400;

export function metaAdsConfigured(env: Env): boolean {
  return !!(env.META_ADS_ACCOUNT_ID && metaAdsToken(env));
}

function metaAdsToken(env: Env): string | undefined {
  return env.META_ADS_TOKEN || env.WHATSAPP_ACCESS_TOKEN;
}

function accountPath(id: string): string {
  const clean = id.trim();
  return clean.startsWith('act_') ? clean : `act_${clean}`;
}

export interface InsightRow {
  date_start: string;
  campaign_id: string;
  campaign_name: string;
  ad_id: string;
  spend: string;
}

export async function fetchInsights(env: Env, since: string, until: string, fetchFn: typeof fetch = fetch): Promise<InsightRow[]> {
  const version = env.WHATSAPP_GRAPH_VERSION ?? 'v21.0';
  const params = new URLSearchParams({
    level: 'ad',
    fields: 'campaign_id,campaign_name,ad_id,spend',
    time_range: JSON.stringify({ since, until }),
    time_increment: '1',
    limit: '500',
    access_token: metaAdsToken(env)!,
  });
  let url: string | undefined = `https://graph.facebook.com/${version}/${accountPath(env.META_ADS_ACCOUNT_ID!)}/insights?${params}`;
  const rows: InsightRow[] = [];
  for (let page = 0; url && page < 20; page++) {
    const res = await fetchFn(url);
    const body = (await res.json().catch(() => ({}))) as { data?: InsightRow[]; paging?: { next?: string }; error?: { message?: string } };
    if (!res.ok) throw new Error(`Meta insights ${res.status}: ${body.error?.message ?? 'request failed'}`);
    rows.push(...(body.data ?? []));
    url = body.paging?.next;
  }
  return rows;
}

export interface SyncResult {
  days: number;
  rows: number;
  written: number;
  campaigns: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function syncMetaAdSpend(ctx: AppCtx, opts: { days?: number; fetchFn?: typeof fetch } = {}): Promise<SyncResult> {
  if (!metaAdsConfigured(ctx.env)) throw new Error('Meta Ads not configured (META_ADS_ACCOUNT_ID + META_ADS_TOKEN)');
  const backfill = opts.days === undefined && !(await ctx.env.KV.get(BACKFILL_KEY));
  const days = backfill ? HISTORY_DAYS : Math.min(Math.max(opts.days ?? 3, 1), HISTORY_DAYS);
  const settings = await loadSettings(ctx);
  const now = ctx.now();
  const until = dayKey(now, settings.timezone);
  const since = dayKey(addMinutes(now, -(days - 1) * 1440), settings.timezone);
  const fx = Number(ctx.env.META_SPEND_FX_RATE ?? '1') || 1;

  const [insights, { campaigns, expenses }] = await Promise.all([
    fetchInsights(ctx.env, since, until, opts.fetchFn),
    ctx.store.listMany(['campaigns', 'expenses'] as const),
  ]);

  const keyFor = (id: string, name: string) =>
    campaigns.find((c) => c.utm_campaign === name || c.utm_campaign === id)?.utm_campaign ?? (name || id);

  // Meta spend per (day, campaign key) + ad -> campaign map
  const want = new Map<string, number>();
  const adMap: Record<string, string> = {};
  for (const r of insights) {
    const key = keyFor(r.campaign_id, r.campaign_name);
    if (r.ad_id) adMap[r.ad_id] = key;
    const k = `${r.date_start}|${key}`;
    want.set(k, (want.get(k) ?? 0) + (Number(r.spend) || 0) * fx);
  }

  // what previous syncs already recorded in the window
  const have = new Map<string, number>();
  for (const e of expenses) {
    if (e.category !== 'ads' || !e.note.startsWith(META_SYNC_NOTE) || e.date < since || e.date > until) continue;
    const k = `${e.date}|${e.campaign}`;
    have.set(k, (have.get(k) ?? 0) + e.amount);
  }

  const b = new Batch(ctx.store);
  const nowIso = now.toISOString();
  const touched = new Set<string>();
  for (const k of new Set([...want.keys(), ...have.keys()])) {
    const delta = round2((want.get(k) ?? 0) - (have.get(k) ?? 0));
    if (Math.abs(delta) < 0.01) continue;
    const [date, campaign] = k.split('|');
    b.append('expenses', {
      id: newId('e_'),
      category: 'ads',
      amount: delta,
      campaign,
      date,
      note: have.has(k) ? `${META_SYNC_NOTE} (adjustment)` : META_SYNC_NOTE,
      user_id: 'system',
      created_at: nowIso,
    });
    touched.add(campaign);
  }
  const written = b.size;
  await b.commit();

  // merge the ad map (only one KV write, and only when something changed)
  if (Object.keys(adMap).length) {
    const prev = ((await ctx.env.KV.get(AD_MAP_KEY, 'json').catch(() => null)) ?? {}) as Record<string, string>;
    const merged = { ...prev, ...adMap };
    if (JSON.stringify(merged) !== JSON.stringify(prev)) await ctx.env.KV.put(AD_MAP_KEY, JSON.stringify(merged));
  }

  if (backfill) await ctx.env.KV.put(BACKFILL_KEY, new Date().toISOString());
  return { days, rows: insights.length, written, campaigns: [...touched] };
}

/** Campaign key for a Click-to-WhatsApp referral (ad id), falling back to the ad id itself. */
export async function campaignForAd(env: Env, adId: string): Promise<string> {
  if (!adId) return '';
  const map = (await env.KV.get(AD_MAP_KEY, 'json').catch(() => null)) as Record<string, string> | null;
  return map?.[adId] ?? adId;
}

export interface MetaCampaign {
  id: string;
  name: string;
  effective_status: string;
  objective?: string;
  start_time?: string;
  stop_time?: string;
}

/** Every campaign of the ad account (active, paused, archived…), newest first. */
export async function fetchMetaCampaigns(env: Env, fetchFn: typeof fetch = fetch): Promise<MetaCampaign[]> {
  const version = env.WHATSAPP_GRAPH_VERSION ?? 'v21.0';
  const params = new URLSearchParams({
    fields: 'id,name,effective_status,objective,start_time,stop_time',
    effective_status: JSON.stringify(['ACTIVE', 'PAUSED', 'ARCHIVED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO']),
    limit: '200',
    access_token: metaAdsToken(env)!,
  });
  let url: string | undefined = `https://graph.facebook.com/${version}/${accountPath(env.META_ADS_ACCOUNT_ID!)}/campaigns?${params}`;
  const out: MetaCampaign[] = [];
  for (let page = 0; url && page < 10; page++) {
    const res = await fetchFn(url);
    const body = (await res.json().catch(() => ({}))) as { data?: MetaCampaign[]; paging?: { next?: string }; error?: { message?: string } };
    if (!res.ok) throw new Error(`Meta campaigns ${res.status}: ${body.error?.message ?? 'request failed'}`);
    out.push(...(body.data ?? []));
    url = body.paging?.next;
  }
  return out;
}
