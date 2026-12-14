import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { campaignForAd, metaAdsConfigured, syncMetaAdSpend, META_SYNC_NOTE } from '../src/server/services/metaAds';
import { getStore, resetMemoryStore } from '../src/server/store';
import { dayKey } from '../src/shared/time';
import { testEnv } from './helpers';

function fakeMeta(rows: () => object[]) {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify({ data: rows() }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
}

describe('Meta Ads spend sync', () => {
  it('needs an ad account and a token', () => {
    expect(metaAdsConfigured(testEnv({}))).toBe(false);
    expect(metaAdsConfigured(testEnv({ META_ADS_ACCOUNT_ID: '123', META_ADS_TOKEN: 't' }))).toBe(true);
  });

  it('writes spend per day+campaign as idempotent deltas and maps ads to campaigns', async () => {
    resetMemoryStore();
    const env = testEnv({ META_ADS_ACCOUNT_ID: '123', META_ADS_TOKEN: 'tok' });
    const store = await getStore(env);
    const now = new Date();
    const ctx: AppCtx = { env, store, now: () => now, waitUntil: () => {} };
    const today = dayKey(now, 'Africa/Casablanca');
    const isMeta = (e: { note: string; date: string }) => e.note.startsWith(META_SYNC_NOTE) && e.date === today;

    let spendA = '100.50';
    const meta = fakeMeta(() => [
      { date_start: today, campaign_id: 'c1', campaign_name: 'Spring Promo', ad_id: 'ad1', spend: spendA },
      { date_start: today, campaign_id: 'c1', campaign_name: 'Spring Promo', ad_id: 'ad2', spend: '20' },
      { date_start: today, campaign_id: 'c2', campaign_name: 'Retarget', ad_id: 'ad3', spend: '5' },
    ]);

    const r1 = await syncMetaAdSpend(ctx, { days: 1, fetchFn: meta.fetchFn });
    expect(meta.urls[0]).toContain('/act_123/insights?');
    expect(r1.written).toBe(2);
    let rows = (await store.list('expenses')).filter(isMeta);
    expect(rows.find((e) => e.campaign === 'Spring Promo')?.amount).toBe(120.5);
    expect(rows.find((e) => e.campaign === 'Retarget')?.amount).toBe(5);

    // same numbers again: nothing written
    expect((await syncMetaAdSpend(ctx, { days: 1, fetchFn: meta.fetchFn })).written).toBe(0);

    // Meta revises spend upward: one adjustment row with the delta
    spendA = '110.50';
    expect((await syncMetaAdSpend(ctx, { days: 1, fetchFn: meta.fetchFn })).written).toBe(1);
    rows = (await store.list('expenses')).filter(isMeta);
    expect(rows.filter((e) => e.campaign === 'Spring Promo').reduce((a, e) => a + e.amount, 0)).toBe(130.5);

    // Click-to-WhatsApp referrals resolve to the same campaign key as the spend
    expect(await campaignForAd(env, 'ad2')).toBe('Spring Promo');
    expect(await campaignForAd(env, 'unknown')).toBe('unknown');
  });
});
