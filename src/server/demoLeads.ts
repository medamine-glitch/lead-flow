/**
 * Realistic demo dataset (≈45 days): campaigns, leads from WhatsApp/form/manual, call logs, notes,
 * WhatsApp messages, reminders, deals, payments, expenses and pre-aggregated daily_stats.
 * Deterministic (seeded PRNG) so screenshots and e2e tests are stable.
 */
import { buildDailyStats, statId } from '../shared/metrics';
import { dayKey } from '../shared/time';
import type { CallLog, Deal, Expense, Lead, Payment } from '../shared/types';
import type { Batch } from './store/Store';

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Youssef', 'Fatima Zahra', 'Mohamed', 'Khadija', 'Omar', 'Salma', 'Hamza', 'Imane', 'Mehdi', 'Sara', 'Anas', 'Hiba', 'Ayoub', 'Nadia', 'Reda', 'Meryem', 'Karim', 'Zineb', 'Othmane', 'Laila', 'Ilyas', 'Soukaina', 'Adil', 'Houda'];
const LAST = ['El Amrani', 'Benali', 'Alaoui', 'Tazi', 'Bennani', 'Chraibi', 'El Idrissi', 'Berrada', 'Lahlou', 'Fassi', 'Ouazzani', 'Kettani', 'Sebti', 'Naciri', 'Bouzid'];
const CITIES = ['Casablanca', 'Rabat', 'Marrakech', 'Tanger', 'Fès', 'Agadir', 'Meknès', 'Kénitra'];
const SERVICES = ['Teeth whitening', 'Dental implant', 'Orthodontics', 'Check-up', 'Veneers'];
const CAMPAIGNS = [
  { id: 'cmp_ramadan', name: 'Ramadan Promo', platform: 'meta', utm: 'ramadan_promo', ads: ['Video smile', 'Carousel before-after'], budget: 6000 },
  { id: 'cmp_implant', name: 'Implants Casablanca', platform: 'google', utm: 'implants_casa', ads: ['Search implants', 'PMax'], budget: 4000 },
  { id: 'cmp_tiktok', name: 'TikTok Whitening', platform: 'tiktok', utm: 'tiktok_whitening', ads: ['UGC review'], budget: 2500 },
];
const NOTES: Record<string, string[]> = {
  no_answer: ['Phone off', 'Rang, no answer', 'Voicemail'],
  interested: ['Wants a quote by WhatsApp', 'Coming Saturday for consultation', 'Asked about payment in 3 times'],
  thinking: ['Will talk with husband', 'Comparing with another clinic'],
  call_back_later: ['At work, call after 6pm', 'Call back next week'],
  price_too_high: ['Found it expensive', 'Budget ~3000 MAD max'],
  didnt_like_service: ['Prefers a clinic closer to home'],
  not_interested: ['Clicked by mistake'],
  wrong_number: ['Wrong number'],
  became_client: ['Booked and paid the deposit'],
};

export function seedDemoLeads(b: Batch, now: Date): void {
  const r = rng(42);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(r() * arr.length)];
  const tz = 'Africa/Casablanca';
  const agents = ['u_sara', 'u_youssef'];
  const DAY = 86_400_000;
  const iso = (t: number) => new Date(t).toISOString();

  for (const c of CAMPAIGNS) {
    b.append('campaigns', { id: c.id, name: c.name, platform: c.platform, utm_campaign: c.utm, status: 'active', budget: c.budget, created_at: iso(now.getTime() - 50 * DAY), updated_at: iso(now.getTime() - 50 * DAY) });
  }

  const leads: Lead[] = [];
  const calls: CallLog[] = [];
  const deals: Deal[] = [];
  const payments: Payment[] = [];
  const expenses: Expense[] = [];
  const clicks: Record<string, number> = {};
  let seq = 0;

  for (let d = 44; d >= 0; d--) {
    const dayStart = now.getTime() - d * DAY;
    // ad spend per day per campaign
    for (const c of CAMPAIGNS) {
      const spend = Math.round((c.budget / 30) * (0.7 + r() * 0.6));
      expenses.push({ id: `e_${d}_${c.id}`, category: 'ads', amount: spend, campaign: c.utm, date: dayKey(new Date(dayStart), tz), note: `${c.platform} daily spend`, user_id: 'u_admin', created_at: iso(dayStart) });
      const k = statId(dayKey(new Date(dayStart), tz), c.utm);
      clicks[k] = Math.round(spend / (45 + r() * 25)); // ~25-40% click-to-message, typical for WhatsApp ads
    }
    const n = d === 0 ? 3 : 1 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      seq++;
      const created = dayStart - Math.floor(r() * 9 * 3_600_000) - (d === 0 ? 0 : 2 * 3_600_000);
      const campaign = r() < 0.85 ? pick(CAMPAIGNS) : null;
      const source = r() < 0.65 ? 'whatsapp' : r() < 0.85 ? 'form' : 'manual';
      const name = `${pick(FIRST)} ${pick(LAST)}`;
      const phone = `+2126${String(10_000_000 + Math.floor(r() * 89_999_999)).slice(0, 8)}`;
      const code = `D${String(seq).padStart(4, '0')}`;
      const assignee = agents[seq % agents.length];
      const lead: Lead = {
        code, full_name: name, phone_e164: phone, phone_raw: phone, email: '', city: pick(CITIES), service_interest: pick(SERVICES),
        source, campaign: campaign?.utm ?? '', utm_source: campaign ? (campaign.platform === 'meta' ? 'facebook' : campaign.platform) : '',
        utm_medium: campaign ? 'paid' : '', utm_campaign: campaign?.utm ?? '', utm_content: '', utm_term: '', ad_name: campaign ? pick(campaign.ads) : '',
        fbclid: '', fbp: '', fbc: '', landing_page: 'https://example.com/offer', referrer: '', attribution: campaign ? (source === 'form' ? 'form' : 'code') : 'none',
        stage: 'new', last_outcome: '', last_note: '', call_attempts: 0, last_call_at: '', next_followup_at: '', assigned_to: assignee, deal_value: 0,
        lost_reason: '', first_message_at: source === 'whatsapp' ? iso(created) : '', last_inbound_at: source === 'whatsapp' ? iso(created) : '',
        last_outbound_at: '', unread: 0, returned_lead: r() < 0.06, archived: false, created_at: iso(created), updated_at: iso(created), ctwa_clid: '', surface: 0, client_ua: '',
      };
      if (source === 'whatsapp') {
        b.append('messages', { wa_message_id: `wamid.demo${seq}a`, lead_code: code, direction: 'in', type: 'text', body: `Bonjour, je voudrais plus d'informations sur ${lead.service_interest.toLowerCase()} [#DEMO${seq}]`, status: 'received', sent_by: '', created_at: iso(created) });
        if (d > 0 || r() < 0.5) {
          b.append('messages', { wa_message_id: `wamid.demo${seq}b`, lead_code: code, direction: 'out', type: 'text', body: 'Bonjour ! Merci pour votre message. Quand pouvons-nous vous appeler ?', status: 'read', sent_by: assignee, created_at: iso(created + 600_000) });
          lead.last_outbound_at = iso(created + 600_000);
        } else lead.unread = 1;
      }
      // call history
      const fate = r();
      const attempts = d === 0 ? 0 : 1 + Math.floor(r() * 3);
      let t = created + 30 * 60_000;
      for (let a = 0; a < attempts; a++) {
        const last = a === attempts - 1;
        let outcome = 'no_answer';
        if (last) {
          if (fate < 0.22 && d > 2) outcome = 'became_client';
          else if (fate < 0.4) outcome = 'interested';
          else if (fate < 0.5) outcome = 'thinking';
          else if (fate < 0.58) outcome = 'call_back_later';
          else if (fate < 0.66) outcome = 'price_too_high';
          else if (fate < 0.72) outcome = 'not_interested';
          else if (fate < 0.75) outcome = 'wrong_number';
          else if (fate < 0.78) outcome = 'didnt_like_service';
        }
        if (t > now.getTime()) break;
        const note = pick(NOTES[outcome]);
        calls.push({ id: `c_${seq}_${a}`, lead_code: code, user_id: assignee, outcome, note, next_followup_at: '', created_at: iso(t) });
        lead.call_attempts++;
        lead.last_outcome = outcome;
        lead.last_note = note;
        lead.last_call_at = iso(t);
        t += DAY * (1 + a);
      }
      const o = lead.last_outcome;
      if (o === 'became_client') {
        lead.stage = 'won';
        const amount = pick([2500, 3500, 4800, 6000, 9000, 12000]);
        lead.deal_value = amount;
        const dealId = `dl_${seq}`;
        deals.push({ id: dealId, lead_code: code, title: lead.service_interest, amount, status: 'won', user_id: assignee, campaign: lead.campaign, source: lead.source, won_at: lead.last_call_at, created_at: lead.last_call_at, updated_at: lead.last_call_at, items: { tiles: Math.round(amount / 30), colors: {}, plinthes: seq % 3 ? 0 : 12, angles: seq % 3 ? 0 : 4, mafloor: 0, delivery: seq % 2 ? 150 : 0, price: amount, advance: seq % 4 ? 0 : 200, ttc: seq % 5 === 0 } });
        const paid = r() < 0.6 ? amount : Math.round(amount * 0.4);
        payments.push({ id: `p_${seq}`, deal_id: dealId, lead_code: code, amount: paid, method: pick(['cash', 'transfer', 'card']), paid_at: lead.last_call_at, note: paid < amount ? 'Deposit' : '', user_id: assignee, created_at: lead.last_call_at });
      } else if (o === 'not_interested' || o === 'wrong_number' || o === 'didnt_like_service') {
        lead.stage = 'lost';
        lead.lost_reason = o;
      } else if (['interested', 'thinking', 'call_back_later', 'price_too_high'].includes(o)) {
        lead.stage = 'follow_up';
      } else if (o === 'no_answer') {
        lead.stage = 'to_call';
      }
      // follow-up reminders for open leads
      if (['to_call', 'follow_up'].includes(lead.stage)) {
        const due = now.getTime() + (r() - 0.45) * 2 * DAY;
        lead.next_followup_at = iso(due);
        b.append('reminders', { id: `r_${seq}`, lead_code: code, user_id: assignee, due_at: iso(due), kind: o === 'no_answer' ? 'retry' : o === 'call_back_later' ? 'callback' : 'followup', status: 'open', note: '', created_at: lead.last_call_at, updated_at: lead.last_call_at });
      } else if (lead.stage === 'new') {
        b.append('reminders', { id: `r_${seq}`, lead_code: code, user_id: assignee, due_at: iso(created + 3_600_000), kind: 'uncalled_new', status: 'open', note: '', created_at: iso(created), updated_at: iso(created) });
      }
      lead.updated_at = lead.last_call_at || lead.created_at;
      leads.push(lead);
    }
  }
  // non-ad expenses
  expenses.push({ id: 'e_rent', category: 'rent', amount: 8000, campaign: '', date: dayKey(new Date(now.getTime() - 20 * DAY), tz), note: 'Office rent', user_id: 'u_admin', created_at: iso(now.getTime() - 20 * DAY) });
  expenses.push({ id: 'e_tools', category: 'tools', amount: 450, campaign: '', date: dayKey(new Date(now.getTime() - 10 * DAY), tz), note: 'Phone credit', user_id: 'u_admin', created_at: iso(now.getTime() - 10 * DAY) });

  for (const l of leads) {
    b.append('leads', l);
    b.append('activity_log', { id: `a_${l.code}`, lead_code: l.code, user_id: '', kind: 'created', data: { source: l.source }, created_at: l.created_at });
  }
  for (const c of calls) b.append('call_logs', c);
  for (const d of deals) b.append('deals', d);
  for (const p of payments) b.append('payments', p);
  for (const e of expenses) b.append('expenses', e);
  const stats = buildDailyStats({ leads, callLogs: calls, deals, payments, expenses, clicks }, tz);
  for (const s of stats) b.append('daily_stats', { ...s, updated_at: now.toISOString() });
}
