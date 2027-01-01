/**
 * Website -> LeadFlow tracking (Meta plan, step 2):
 * a click code links the WhatsApp message to the click (campaign, ad, fbc, fbp, landing page, browser),
 * no code = no campaign (no more guessing), and a form sent both directly and through the Google Sheet is one lead.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import type { AppCtx } from '../src/server/context';
import { publicApiKey } from '../src/server/lib/publicKey';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import type { SheetsClient } from '../src/server/google/sheets';
import { syncSheets, type SyncState } from '../src/server/services/sheetSync';
import { processWebhookPayload } from '../src/server/services/whatsapp';
import { getStore, resetMemoryStore } from '../src/server/store';
import type { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { dayKey } from '../src/shared/time';
import { testEnv } from './helpers';

const ORIGIN = 'https://www.clipsol.space';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148';
const AD = {
  utm_source: 'facebook', utm_campaign: 'CLIPSOL | Leads | Old vs New | v3 clean', ad_name: 'Video salon',
  fbclid: 'IwAR123', fbp: 'fb.1.1735732800000.111', fbc: 'fb.1.1735732800000.IwAR123', landing_page: 'https://www.clipsol.space/?fbclid=IwAR123',
};

let ts = Math.floor(Date.now() / 1000);
const msg = (from: string, text: string, id: string) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: from, profile: { name: 'Karim' } }], messages: [{ id, from, timestamp: String(ts++), type: 'text', text: { body: text } }] } }] }],
});

async function setup() {
  resetMemoryStore();
  resetMemoryLimits();
  const env = testEnv({ PUBLIC_CORS_ORIGINS: `${ORIGIN},https://clipsol.space` });
  const app = createApp();
  const store = (await getStore(env)) as MemoryStore;
  const key = await publicApiKey(env.PUBLIC_API_KEY_SALT, 1);
  const post = (path: string, body: unknown) =>
    app.request(`/api/public${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-api-key': key, 'user-agent': UA }, body: JSON.stringify(body) }, env);
  const ctx: AppCtx = { env, store, now: () => new Date(), waitUntil: () => {} };
  // the memory store starts with demo leads: look leads up by phone
  const byPhone = async (p: string) => (await store.list('leads')).filter((l) => l.phone_e164 === p);
  return { env, store, post, ctx, byPhone };
}

describe('WhatsApp button click -> message with the code', () => {
  beforeEach(() => resetMemoryLimits());

  it('the lead gets campaign, ad name, fbc, fbp, landing page and browser of that click', async () => {
    const { post, ctx, byPhone } = await setup();
    const res = await post('/wa-click', { ...AD, client_ua: 'forged' });
    expect(res.status).toBe(200);
    const { code } = (await res.json()) as { code: string };
    await processWebhookPayload(ctx, msg('212612345678', `Bonjour, je veux un devis [#${code}]`, 'w1'));
    const [lead] = await byPhone('+212612345678');
    expect(lead).toMatchObject({
      source: 'whatsapp', attribution: 'code', campaign: AD.utm_campaign, utm_campaign: AD.utm_campaign, ad_name: 'Video salon',
      fbc: AD.fbc, fbp: AD.fbp, fbclid: 'IwAR123', landing_page: AD.landing_page,
      client_ua: UA, // from the request header, never from the body
    });
  });

  it('works when the sheet saved the WhatsApp number as a number (live bug: HTTP 500)', async () => {
    const { post, store } = await setup();
    const b = new Batch(store);
    b.append('settings', { key: 'whatsapp_display_number', value: 212657061722, updated_at: '' } as never);
    await b.commit();
    const res = await post('/wa-click', AD);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { code: string; whatsappUrl: string };
    expect(body.whatsappUrl).toContain('https://wa.me/212657061722?text=');
    expect(body.code).toMatch(/^[A-Z2-9]{5}$/);
  });

  it('a message without a code gets no campaign, even right after someone clicked', async () => {
    const { post, ctx, byPhone } = await setup();
    expect((await post('/wa-click', AD)).status).toBe(200); // another visitor's click, 1 second ago
    await processWebhookPayload(ctx, msg('212698765432', 'Bonjour, prix ?', 'w2'));
    const [lead] = await byPhone('+212698765432');
    expect(lead).toMatchObject({ source: 'whatsapp', attribution: 'none', campaign: '', fbc: '', fbp: '', client_ua: '' });
  });

  it('a code sent later in the conversation fills what the lead is missing, and keeps its first campaign', async () => {
    const { post, ctx, byPhone } = await setup();
    await processWebhookPayload(ctx, msg('212611112222', 'Salam', 'w3')); // no code: no campaign
    const { code } = (await (await post('/wa-click', AD)).json()) as { code: string };
    await processWebhookPayload(ctx, msg('212611112222', `Voici ma demande [#${code}]`, 'w4'));
    let [lead] = await byPhone('+212611112222');
    expect(lead).toMatchObject({ attribution: 'code', campaign: AD.utm_campaign, fbc: AD.fbc, fbp: AD.fbp, client_ua: UA });

    const { code: other } = (await (await post('/wa-click', { ...AD, utm_campaign: 'dalle pvc', fbc: 'fb.1.2.other' })).json()) as { code: string };
    await processWebhookPayload(ctx, msg('212611112222', `Encore [#${other}]`, 'w5'));
    [lead] = await byPhone('+212611112222');
    expect(lead).toMatchObject({ campaign: AD.utm_campaign, fbc: AD.fbc }); // first touch kept
    expect(await byPhone('+212611112222')).toHaveLength(1);
  });
});

describe('website form: sent to LeadFlow and to the Google Sheet = one lead', () => {
  beforeEach(() => resetMemoryLimits());
  const HEADER = ['Date', 'Name', 'Phone', 'City', 'Address', 'Activity', 'Tiles', 'm2', 'Price', 'Spaces', 'Detail', 'Theme', 'Status', 'Notes'];
  const sheetDate = (d: Date) => dayKey(d, 'Africa/Casablanca').split('-').reverse().join('/');
  const fake = (rows: unknown[][]) => ({ get: async () => rows }) as unknown as SheetsClient;

  it('keeps the campaign from the direct post, adds the sheet details as a note, is not a "returning" lead', async () => {
    const { post, store, byPhone } = await setup();
    const res = await post('/leads', { ...AD, full_name: 'Salma', phone: '0661234567', city: 'Rabat', service_interest: 'Chambre enfant' });
    expect(res.status).toBe(201);
    const state: SyncState = { orders: {}, landing: {} };
    const rows = [HEADER, [sheetDate(new Date()), 'Salma', '0661234567', 'Rabat', '', 'Chambre enfant', '', '12', '', '', '', '', '', '']];
    await syncSheets({ store, ordersClient: null, ordersTab: '', landingClient: fake(rows), landingTab: 'Sheet1', state, now: new Date(Date.now() + 5 * 60_000) });

    const leads = await byPhone('+212661234567');
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: 'form', phone_e164: '+212661234567', returned_lead: false, campaign: AD.utm_campaign, fbc: AD.fbc, fbp: AD.fbp, client_ua: UA });
    expect((await store.list('notes')).some((n) => n.lead_code === leads[0].code && n.body.startsWith('Formulaire site'))).toBe(true);
  });

  it('the same phone sending the form again another day is a returning lead (still one lead)', async () => {
    const { post, store, byPhone } = await setup();
    await post('/leads', { ...AD, full_name: 'Salma', phone: '0661234567' });
    const state: SyncState = { orders: {}, landing: {} };
    const today = sheetDate(new Date());
    const later = sheetDate(new Date(Date.now() + 3 * 86_400_000));
    const row = (d: string) => [d, 'Salma', '0661234567', 'Rabat', '', '', '', '', '', '', '', '', '', ''];
    await syncSheets({ store, ordersClient: null, ordersTab: '', landingClient: fake([HEADER, row(today)]), landingTab: 'Sheet1', state, now: new Date() });
    expect((await byPhone('+212661234567'))[0].returned_lead).toBe(false);
    await syncSheets({ store, ordersClient: null, ordersTab: '', landingClient: fake([HEADER, row(today), row(later)]), landingTab: 'Sheet1', state, now: new Date(Date.now() + 3 * 86_400_000) });
    const leads = await byPhone('+212661234567');
    expect(leads).toHaveLength(1);
    expect(leads[0].returned_lead).toBe(true);
  });

  it('a form only in the sheet (LeadFlow was down) still becomes a lead', async () => {
    const { store, byPhone } = await setup();
    const state: SyncState = { orders: {}, landing: {} };
    await syncSheets({ store, ordersClient: null, ordersTab: '', landingClient: fake([HEADER, [sheetDate(new Date()), 'Hind', '0677777777', 'Fes', '', '', '', '', '', '', '', '', '', '']]), landingTab: 'Sheet1', state, now: new Date() });
    const leads = await byPhone('+212677777777');
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: 'form', full_name: 'Hind', campaign: '' });
  });
});
