import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { getStore, resetMemoryStore } from '../src/server/store';
import { Batch } from '../src/server/store/Store';
import { categoryOf, guessHeaderRow, guessMapping, parseCsv, splitEmails } from '../src/shared/importTable';
import { resellerQuote, statusFromCalls } from '../src/server/services/resellers';
import { authed, login, testEnv } from './helpers';

type App = ReturnType<typeof createApp>;
const json = async <T>(r: Response) => (await r.json()) as T;

async function setup() {
  const app = createApp();
  const env = testEnv();
  const admin = await login(app, env, 'admin@demo.local', 'admin1234');
  return { app, env, admin };
}

async function createReseller(app: App, env: ReturnType<typeof testEnv>, admin: string, body: Record<string, unknown>) {
  const res = await app.request('/api/resellers', authed(admin, { method: 'POST', body: JSON.stringify(body) }), env);
  expect(res.status).toBe(201);
  return (await json<{ reseller: { id: string; lead_code: string } }>(res)).reseller;
}

describe('resellers', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });

  it('creates a reseller linked to a CRM client with source "revendeur"', async () => {
    const { app, env, admin } = await setup();
    const r = await createReseller(app, env, admin, { name: 'Karim', company: 'Sol Pro', phone: '0661000111', city: 'Rabat', price_tile: 22 });
    expect(r.lead_code).toBeTruthy();
    const lead = await json<{ lead: { source: string; phone_e164: string } }>(await app.request(`/api/leads/${r.lead_code}`, authed(admin), env));
    expect(lead.lead.source).toBe('revendeur');
    expect(lead.lead.phone_e164).toBe('+212661000111');
    // same phone again: refused (no duplicates)
    const dup = await app.request('/api/resellers', authed(admin, { method: 'POST', body: JSON.stringify({ name: 'X', phone: '+212 661 000 111' }) }), env);
    expect(dup.status).toBe(409);
    const list = await json<{ resellers: { id: string }[]; totals: { count: number } }>(await app.request('/api/resellers', authed(admin), env));
    expect(list.totals.count).toBe(1);
  });

  it('revendeur contacts stay out of the Board, List and Today, and agents cannot open them', async () => {
    const { app, env, admin } = await setup();
    const r = await createReseller(app, env, admin, { name: 'SIB contact', phone: '0661000999' });
    const agent = await login(app, env, 'sara@demo.local', 'agent1234');
    for (const who of [admin, agent]) {
      const list = await json<{ leads: { code: string }[] }>(await app.request('/api/leads', authed(who), env));
      expect(list.leads.some((l) => l.code === r.lead_code)).toBe(false);
    }
    expect((await app.request(`/api/leads/${r.lead_code}`, authed(agent), env)).status).toBe(403);
    expect((await app.request(`/api/leads/${r.lead_code}`, authed(admin), env)).status).toBe(200);
  });

  it('a lead can be added without a name, and only an admin can delete (archive) it', async () => {
    const { app, env, admin } = await setup();
    const res = await app.request('/api/leads', authed(admin, { method: 'POST', body: JSON.stringify({ phone: '0661223344', source: 'whatsapp' }) }), env);
    expect(res.status).toBe(201);
    const { lead } = await json<{ lead: { code: string; full_name: string } }>(res);
    expect(lead.full_name).toBe('');
    const agent = await login(app, env, 'sara@demo.local', 'agent1234');
    await app.request(`/api/leads/${lead.code}`, authed(admin, { method: 'PATCH', body: JSON.stringify({ assigned_to: '' }) }), env);
    expect((await app.request(`/api/leads/${lead.code}`, authed(agent, { method: 'PATCH', body: JSON.stringify({ archived: true }) }), env)).status).toBe(403);
    const ok = await app.request(`/api/leads/${lead.code}`, authed(admin, { method: 'PATCH', body: JSON.stringify({ archived: true, surface: 22.5 }) }), env);
    expect(ok.status).toBe(200);
    const list = await json<{ leads: { code: string }[] }>(await app.request('/api/leads', authed(admin), env));
    expect(list.leads.some((l) => l.code === lead.code)).toBe(false);
  });

  it('agents see only the won clients they handle', async () => {
    const { canAccess } = await import('../src/server/services/leads');
    const agent = { id: 'u_aya', role: 'agent' as const };
    expect(canAccess(agent, { assigned_to: '', stage: 'won' }, true)).toBe(false); // old client
    expect(canAccess(agent, { assigned_to: 'u_other', stage: 'won' }, true)).toBe(false);
    expect(canAccess(agent, { assigned_to: 'u_aya', stage: 'won' })).toBe(true);
    expect(canAccess(agent, { assigned_to: '', stage: 'to_call' })).toBe(true);
    expect(canAccess({ id: 'u_admin', role: 'admin' }, { assigned_to: '', stage: 'won' })).toBe(true);
  });

  it('agents cannot open the resellers admin', async () => {
    const { app, env } = await setup();
    const agent = await login(app, env, 'sara@demo.local', 'agent1234');
    expect((await app.request('/api/resellers', authed(agent), env)).status).toBe(403);
  });

  it('imports by phone: creates new ones, updates existing ones, skips bad rows', async () => {
    const { app, env, admin } = await setup();
    await createReseller(app, env, admin, { name: 'Karim', phone: '0661000111' });
    const rows = [
      { name: 'Karim', phone: '06 61 00 01 11', city: 'Rabat', price_tile: '21,5', extra: { Région: 'Nord' } },
      { name: 'Nadia', company: 'Déco Sol', phone: '0662000222', status: 'prospect' },
      { name: 'Sans numéro', phone: '' },
      { name: 'Mauvais', phone: '12' },
    ];
    const res = await json<{ created: number; updated: number; skipped: unknown[] }>(
      await app.request('/api/resellers/import', authed(admin, { method: 'POST', body: JSON.stringify({ rows }) }), env),
    );
    expect(res).toMatchObject({ created: 1, updated: 1 });
    expect(res.skipped).toHaveLength(2);
    const list = await json<{ resellers: { name: string; city: string; price_tile: number; status: string; extra: Record<string, string> }[] }>(await app.request('/api/resellers', authed(admin), env));
    const karim = list.resellers.find((r) => r.name === 'Karim')!;
    expect(karim).toMatchObject({ city: 'Rabat', price_tile: 21.5, extra: { Région: 'Nord' } });
    expect(list.resellers.find((r) => r.name === 'Nadia')?.status).toBe('new');
    // importing the same rows again changes nothing
    const again = await json<{ created: number; updated: number; unchanged: number }>(
      await app.request('/api/resellers/import', authed(admin, { method: 'POST', body: JSON.stringify({ rows: rows.slice(0, 2) }) }), env),
    );
    expect(again).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
  });

  it('imports the SIB layout: category, second phone, several emails, "Not contacted"', async () => {
    const { app, env, admin } = await setup();
    const rows = [
      { name: 'Hicham benazzouz', company: 'Quincaillerie Benazzouz', category: 'Reseller', city: 'Oujda', phone: '06 76 78 74 86', email: 'benazzouz.quincaillerie@gmail.com / Hichambenazzouz1@gmail.com', status: 'Not contacted', extra: { 'Landline / fax': '05 36 50 19 31' } },
      { name: 'Mostapha LBAHJA', company: 'Marbre & Granit', category: 'Installer', phone: '', phone2: '07 12 16 86 53', status: 'Not contacted' },
    ];
    const res = await json<{ created: number; skipped: unknown[] }>(await app.request('/api/resellers/import', authed(admin, { method: 'POST', body: JSON.stringify({ rows }) }), env));
    expect(res).toMatchObject({ created: 2, skipped: [] });
    const list = await json<{ resellers: { name: string; category: string; status: string; email: string; phone_e164: string; extra: Record<string, string> }[] }>(await app.request('/api/resellers', authed(admin), env));
    const h = list.resellers.find((r) => r.name === 'Hicham benazzouz')!;
    expect(h).toMatchObject({ category: 'revendeur', status: 'new', email: 'benazzouz.quincaillerie@gmail.com', extra: { 'Autres emails': 'hichambenazzouz1@gmail.com', 'Landline / fax': '05 36 50 19 31' } });
    const m = list.resellers.find((r) => r.name === 'Mostapha LBAHJA')!;
    expect(m).toMatchObject({ category: 'poseur', phone_e164: '+212712168653' });
  });

  it('portal: the reseller logs in, orders at their prices, and cannot reach staff data', async () => {
    const { app, env, admin } = await setup();
    const r = await createReseller(app, env, admin, { name: 'Karim', company: 'Sol Pro', phone: '0661000111', email: 'karim@solpro.ma', price_tile: 20, price_plinthe: 8 });
    // no access until the admin turns it on
    const before = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'karim@solpro.ma', password: 'portal-pass-1' }) }, env);
    expect(before.status).toBe(401);
    expect((await app.request(`/api/resellers/${r.id}/portal`, authed(admin, { method: 'POST', body: JSON.stringify({ enabled: true, password: 'portal-pass-1' }) }), env)).status).toBe(200);
    const cookie = await login(app, env, 'karim@solpro.ma', 'portal-pass-1');

    // staff routes are closed to the reseller session
    for (const path of ['/api/auth/me', '/api/leads', '/api/orders', '/api/finance', '/api/resellers', '/api/team']) {
      expect((await app.request(path, authed(cookie), env)).status, path).toBe(401);
    }
    // and a staff session cannot use the portal
    expect((await app.request('/api/portal/me', authed(admin), env)).status).toBe(401);

    const me = await json<{ reseller: { company: string; prices: { tile: number } } }>(await app.request('/api/portal/me', authed(cookie), env));
    expect(me.reseller).toMatchObject({ company: 'Sol Pro', prices: { tile: 20 } });

    const res = await app.request('/api/portal/orders', authed(cookie, { method: 'POST', body: JSON.stringify({ colors: { NOIR: 100, JAUNE: 50 }, plinthes: 10 }) }), env);
    expect(res.status).toBe(201);
    const order = (await json<{ order: { status: string; tiles: number; prix_final: number; reseller_id: string; lead_code: string } }>(res)).order;
    // 150 tiles × 20 + 10 plinthes × 8 + delivery 5 boxes × 35
    expect(order).toMatchObject({ status: 'pending', tiles: 150, prix_final: 150 * 20 + 80 + 5 * 35, reseller_id: r.id, lead_code: r.lead_code });

    // the admin sees it in Orders, labelled as a reseller order
    const orders = await json<{ orders: { id: string; created_by_name: string }[] }>(await app.request('/api/orders', authed(admin), env));
    expect(orders.orders[0].created_by_name).toBe('Revendeur (portail)');
    const mine = await json<{ sent: { status: string }[] }>(await app.request('/api/portal/orders', authed(cookie), env));
    expect(mine.sent).toHaveLength(1);

    // cutting access logs the reseller out
    await app.request(`/api/resellers/${r.id}/portal`, authed(admin, { method: 'POST', body: JSON.stringify({ enabled: false }) }), env);
    expect((await app.request('/api/portal/me', authed(cookie), env)).status).toBe(401);
  });

  it('counts orders of the same phone (from the orders sheet) in revenue and profit', async () => {
    const { app, env, admin } = await setup();
    const r = await createReseller(app, env, admin, { name: 'Karim', phone: '0661000111' });
    const store = await getStore(env);
    const b = new Batch(store);
    const at = new Date().toISOString();
    b.append('deals', { id: 'dl_1', lead_code: r.lead_code, title: 'Commande A1', amount: 3000, status: 'won', won_at: at, created_at: at, items: { tiles: 150, colors: { NOIR: 150 }, plinthes: 0, angles: 0, mafloor: 2200, delivery: 175, price: 3000, advance: 0 } });
    b.append('deals', { id: 'dl_2', lead_code: r.lead_code, title: 'Commande A2', amount: 1000, status: 'open', created_at: at, items: { tiles: 50, colors: {}, plinthes: 0, angles: 0, mafloor: 800, delivery: 70, price: 1000, advance: 0 } });
    await b.commit();
    const d = await json<{ stats: { orders: number; open: number; revenue: number; profit: number; days_since_order: number }; deals: unknown[] }>(await app.request(`/api/resellers/${r.id}`, authed(admin), env));
    expect(d.stats).toMatchObject({ orders: 1, open: 1, revenue: 3000, profit: 800, days_since_order: 0 });
    expect(d.deals).toHaveLength(2);
  });

  it('Google Sheet sync: applies only rows changed in the sheet, keeps edits made in the app', async () => {
    const { app, env, admin } = await setup();
    const store = await getStore(env);
    const ctx = { env, store, now: () => new Date(), waitUntil: () => {} };
    const { syncResellerSheet } = await import('../src/server/services/resellers');
    const { upsertSetting } = await import('../src/server/services/leads');
    const b = new Batch(store);
    upsertSetting(b, (await store.list('settings')).map((r) => r.key), new Date().toISOString())('reseller_sync', { enabled: true, url: 'https://docs.google.com/spreadsheets/d/x', tab: 'Contacts SIB 2026', mapping: {}, keep_extra: true });
    await b.commit();
    const table = [
      ['', 'WHO THEY ARE', '', 'CONTACT DETAILS'],
      ['', 'Full name', 'Company', 'Client category', 'City', 'Mobile', 'Status'],
      ['9', 'Abdelghafour TEBBAI', 'Marbre Italien', 'Reseller', '', '06 45 86 01 44', 'Not contacted'],
      ['14', 'REMCH FAISSAL', 'Extra Sol (2S)', 'Installer', '', '06 61 80 13 40', 'Not contacted'],
    ];
    const read = async () => ({ tab: 'Contacts SIB 2026', rows: table.map((r) => [...r]) });
    const run1 = await syncResellerSheet(ctx, read);
    expect(run1).toMatchObject({ rows: 2, changed: 2, created: 2 });

    // the team works on a contact in the app
    const list = await json<{ resellers: { id: string; name: string; status: string; city: string; category: string }[] }>(await app.request('/api/resellers', authed(admin), env));
    const tebbai = list.resellers.find((r) => r.name === 'Abdelghafour TEBBAI')!;
    await app.request(`/api/resellers/${tebbai.id}`, authed(admin, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) }), env);

    // nothing changed in the sheet: nothing applied, the app edit stays
    expect(await syncResellerSheet(ctx, read)).toMatchObject({ changed: 0 });
    // the sheet changes for the other contact only
    table[3][4] = 'Casablanca';
    expect(await syncResellerSheet(ctx, read)).toMatchObject({ changed: 1, updated: 1, created: 0 });
    const after = await json<typeof list>(await app.request('/api/resellers', authed(admin), env));
    expect(after.resellers.find((r) => r.name === 'Abdelghafour TEBBAI')?.status).toBe('active');
    expect(after.resellers.find((r) => r.name === 'REMCH FAISSAL')).toMatchObject({ city: 'Casablanca', category: 'poseur' });

    // a new row in the sheet arrives too
    table.push(['17', 'Mostapha LBAHJA', 'Marbre & Granit', 'Installer', '', '07 12 16 86 53', 'Not contacted']);
    expect(await syncResellerSheet(ctx, read)).toMatchObject({ changed: 1, created: 1 });
  });

  it('detail page survives orders with missing or odd dates', async () => {
    const { app, env, admin } = await setup();
    const r = await createReseller(app, env, admin, { name: 'Karim', phone: '0661000111', status: 'new' });
    expect((await app.request(`/api/resellers/${r.id}`, authed(admin), env)).status).toBe(200);
    const store = await getStore(env);
    const b = new Batch(store);
    b.append('deals', { id: 'dl_x', lead_code: r.lead_code, title: 'A', amount: 500, status: 'won', won_at: '', created_at: 'n/a', items: null });
    b.append('deals', { id: 'dl_y', lead_code: r.lead_code, title: 'B', amount: 700, status: 'won', won_at: '31/08/2026', created_at: '', items: 'oops' });
    await b.commit();
    const res = await app.request(`/api/resellers/${r.id}`, authed(admin), env);
    expect(res.status).toBe(200);
    expect((await json<{ stats: { orders: number; revenue: number } }>(res)).stats).toMatchObject({ orders: 2, revenue: 1200 });
  });

  it('own statuses, optional name, no follow-up reminders', async () => {
    const { app, env, admin } = await setup();
    // only the phone is required
    const r = await createReseller(app, env, admin, { phone: '0661000333' });
    expect(r).toMatchObject({ name: '', status: 'new' });
    // statuses come from their own list
    const bad = await app.request(`/api/resellers/${r.id}`, authed(admin, { method: 'PATCH', body: JSON.stringify({ status: 'interested_x' }) }), env);
    expect(bad.status).toBe(400);
    const up = await app.request(`/api/resellers/${r.id}`, authed(admin, { method: 'PATCH', body: JSON.stringify({ status: 'interested', city: 'Fès', activity: 'Quincaillerie' }) }), env);
    expect(up.status).toBe(200);
    expect((await json<{ reseller: { city: string; extra: Record<string, string> } }>(up)).reseller).toMatchObject({ city: 'Fès', extra: { Activité: 'Quincaillerie' } });
    const list = await json<{ statuses: { id: string; label: string; color: string }[]; resellers: { id: string; status: string }[] }>(await app.request('/api/resellers', authed(admin), env));
    expect(list.statuses.map((s) => s.id)).toContain('not_interested');
    expect(list.resellers.find((x) => x.id === r.id)?.status).toBe('interested');
    // a call on a reseller schedules nothing
    const call = await app.request(`/api/leads/${r.lead_code}/calls`, authed(admin, { method: 'POST', body: JSON.stringify({ outcome: 'no_answer', note: '' }) }), env);
    expect(call.status).toBe(201);
    const store = await getStore(env);
    expect((await store.list('reminders')).filter((x) => x.lead_code === r.lead_code && x.status === 'open')).toHaveLength(0);
    expect((await store.get('leads', r.lead_code))?.next_followup_at).toBe('');
    // old 'prospect' rows take their status from the last call result (called: no answer -> Pas de réponse)
    const b = new Batch(store);
    b.update('resellers', r.id, { status: 'prospect' });
    await b.commit();
    const again = await json<{ resellers: { id: string; status: string; lead: { last_outcome: string } }[] }>(await app.request('/api/resellers', authed(admin), env));
    expect(again.resellers.find((x) => x.id === r.id)).toMatchObject({ status: 'no_answer', lead: { last_outcome: 'no_answer' } });
    const st = list.statuses as never;
    expect(statusFromCalls('prospect', { last_outcome: 'interested', call_attempts: 1, last_call_at: 'x' }, st)).toBe('interested');
    expect(statusFromCalls('prospect', { last_outcome: 'became_client', call_attempts: 1, last_call_at: 'x' }, st)).toBe('active');
    expect(statusFromCalls('prospect', { last_outcome: 'thinking_more', call_attempts: 1, last_call_at: 'x' }, st)).toBe('contacted');
    expect(statusFromCalls('prospect', { last_outcome: '', call_attempts: 0, last_call_at: '' }, st)).toBe('new');
    expect(statusFromCalls('inactive', { last_outcome: 'interested', call_attempts: 1, last_call_at: 'x' }, st)).toBe('inactive');
  });

  it('prices: delivery added per box unless included', () => {
    const costs = { tiles_per_box: 30, box_price: 35 };
    expect(resellerQuote({ price_tile: 20, price_plinthe: 0, price_angle: 0, delivery_included: false }, { tiles: 31, plinthes: 0, angles: 0 }, costs).total).toBe(31 * 20 + 70);
    expect(resellerQuote({ price_tile: 20, price_plinthe: 0, price_angle: 0, delivery_included: true }, { tiles: 31, plinthes: 0, angles: 0 }, costs).total).toBe(620);
  });
});

describe('import file reading', () => {
  it('parses French CSV (;) with quotes and guesses the columns', () => {
    const t = parseCsv('\uFEFFNom;Société;Téléphone;Ville;Prix dalle\n"Karim; fils";Sol Pro;0661000111;Rabat;"21,5"\n');
    expect(t).toEqual([
      ['Nom', 'Société', 'Téléphone', 'Ville', 'Prix dalle'],
      ['Karim; fils', 'Sol Pro', '0661000111', 'Rabat', '21,5'],
    ]);
    expect(guessMapping(t[0])).toEqual(['name', 'company', 'phone', 'city', 'price_tile']);
  });

});

describe('the SIB contacts file layout', () => {
  const groups = ['', 'WHO THEY ARE', '', '', 'THEIR COMPANY', '', '', '', 'CONTACT DETAILS'];
  const header = ['', 'Full name', 'Job title', 'Role / what he does', 'Company', 'Company type', 'Client category', 'City', 'Mobile', 'Mobile 2', 'Landline / fax', 'Email', 'Website / Instagram', 'Gave visit card?', 'Visit card photo', 'Status', 'Next action date', 'Notes'];
  it('finds the header row under the group titles and matches the columns', () => {
    expect(guessHeaderRow([groups, header, ['9', 'Abdelghafour TEBBAI']])).toBe(2);
    const m = guessMapping(header);
    const at = (h: string) => m[header.indexOf(h)];
    expect(at('Full name')).toBe('name');
    expect(at('Company')).toBe('company');
    expect(at('Company type')).toBe('');
    expect(at('Client category')).toBe('category');
    expect(at('City')).toBe('city');
    expect(at('Mobile')).toBe('phone');
    expect(at('Mobile 2')).toBe('phone2');
    expect(at('Landline / fax')).toBe('');
    expect(at('Email')).toBe('email');
    expect(at('Status')).toBe('status');
    expect(at('Notes')).toBe('note');
    expect(at('Job title')).toBe('');
  });
  it('reads categories and several emails in one cell', () => {
    expect(categoryOf('Reseller')).toBe('revendeur');
    expect(categoryOf('Installer')).toBe('poseur');
    expect(categoryOf('Client')).toBe('client');
    expect(categoryOf('Particulier')).toBe('client');
    expect(categoryOf("Bureau d'études")).toBe('bureau_etude');
    expect(categoryOf('Architecte')).toBe('architecte');
    expect(categoryOf("Cabinet d'architecture")).toBe('architecte');
    expect(categoryOf('Promoteur immobilier')).toBe('promoteur');
    expect(categoryOf('Carreleur')).toBe('poseur');
    expect(splitEmails('benazzouz.quincaillerie@gmail.com / Hichambenazzouz1@gmail.com')).toEqual(['benazzouz.quincaillerie@gmail.com', 'hichambenazzouz1@gmail.com']);
  });
});
