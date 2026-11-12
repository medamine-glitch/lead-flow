/**
 * Request-budget simulation: runs the REAL services against a fake Google Sheets API with a simulated
 * clock, for 4 users (1 admin + 3 agents) during a busy hour, and counts:
 *  - Worker / Functions requests
 *  - Sheets read & write requests per minute
 *  - KV writes
 * Used by `npm run budget` (writes docs/request-budget.md) and tests/budget.test.ts (asserts limits).
 */
import { TAB_NAMES, columnsOf, valuesFromRow, type TabName } from '../src/shared/tabs';
import type { AppCtx } from '../src/server/context';
import type { SessionUser } from '../src/server/env';
import { processReminders, runCron } from '../src/server/cron';
import { seedDemo } from '../src/server/demo';
import { SheetsClient } from '../src/server/google/sheets';
import { MemoryKV } from '../src/server/lib/memoryKv';
import { logCall } from '../src/server/services/calls';
import { createClick } from '../src/server/services/clicks';
import { ingestLead, leadDetail, listLeadCards } from '../src/server/services/leads';
import { today } from '../src/server/services/reminders';
import { chatInbox, processWebhookPayload } from '../src/server/services/whatsapp';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { SheetsStore, resetSheetsCaches } from '../src/server/store/SheetsStore';
import { Batch } from '../src/server/store/Store';
import { FakeSheets } from '../tests/fakeSheets';

export interface SimOptions {
  minutes?: number;
  users?: number;
  boardPollSec?: number;
  bellPollSec?: number;
  chatPollSec?: number;
  callsPerAgentPerHour?: number;
  inboundPerHour?: number;
  clicksPerHour?: number;
  formsPerHour?: number;
}

export interface SimResult {
  opts: Required<SimOptions>;
  workerRequests: Record<string, number>;
  workerTotal: number;
  sheetsReads: number;
  sheetsWrites: number;
  readsPerMinute: number[];
  writesPerMinute: number[];
  peakReadsPerMin: number;
  peakWritesPerMin: number;
  kvWrites: number;
  kvReads: number;
  kvLists: number;
}

const DEFAULTS: Required<SimOptions> = {
  minutes: 60,
  users: 4,
  boardPollSec: 25,
  bellPollSec: 30,
  chatPollSec: 15,
  callsPerAgentPerHour: 12,
  inboundPerHour: 40,
  clicksPerHour: 60,
  formsPerHour: 4,
};

export async function simulate(o: SimOptions = {}): Promise<SimResult> {
  const opts = { ...DEFAULTS, ...o };
  resetSheetsCaches();
  const start = new Date('2025-03-12T09:00:00Z'); // Wednesday 10:00 Casablanca
  let clock = start.getTime();

  // 1) seed realistic data and load it into the fake spreadsheet
  const mem = new MemoryStore();
  await seedDemo(mem, { withLeads: true, now: start });
  const fake = new FakeSheets();
  const dump = mem.dump();
  for (const t of TAB_NAMES) {
    const h = columnsOf(t);
    fake.addTab(t, h, (dump[t] ?? []).map((r) => valuesFromRow(t as TabName, h, r)));
  }
  fake.requests = { reads: 0, writes: 0, token: 0 };

  const kv = new MemoryKV();
  kv.now = () => clock;
  const client = new SheetsClient({ spreadsheetId: 'SIM', getToken: async () => 'tok', fetchFn: fake.fetch, sleep: async () => {} });
  const store = new SheetsStore({ spreadsheetId: 'SIM', client, kv: kv as unknown as KVNamespace, now: () => clock });
  const pending: Promise<unknown>[] = [];
  const ctx: AppCtx = {
    env: { KV: kv as unknown as KVNamespace, STORE_DRIVER: 'sheets', SESSION_SECRET: 's', PUBLIC_API_KEY_SALT: 's', CRON_SECRET: 'c', APP_TIMEZONE: 'Africa/Casablanca' },
    store,
    now: () => new Date(clock),
    waitUntil: (p) => void pending.push(p.catch(() => {})),
  };

  const users = (await mem.list('users')).slice(0, opts.users);
  const sessions: SessionUser[] = users.map((u) => ({ id: u.id, role: u.role as 'admin' | 'agent', name: u.name, email: u.email, sv: 1 }));
  while (sessions.length < opts.users) sessions.push({ ...sessions[1], name: `Agent ${sessions.length}` }); // extra agent sharing a demo agent's leads
  const worker: Record<string, number> = {};
  const hit = (k: string) => (worker[k] = (worker[k] ?? 0) + 1);
  const auth = async (u: SessionUser) => store.get('users', u.id); // requireAuth does this on every request

  const readsPerMinute: number[] = [];
  const writesPerMinute: number[] = [];
  let lastR = 0;
  let lastW = 0;
  let waSeq = 0;
  let phoneSeq = 0;
  const every = (sec: number, t: number, offset = 0) => sec > 0 && (t + offset) % sec === 0;
  const perHour = (n: number, t: number) => n > 0 && t % Math.max(1, Math.round(3600 / n)) === 0;

  for (let t = 0; t < opts.minutes * 60; t++) {
    clock = start.getTime() + t * 1000;
    for (let i = 0; i < sessions.length; i++) {
      const u = sessions[i];
      const off = i * 7; // users are not synchronised
      if (every(opts.bellPollSec, t, off)) {
        hit('GET /notifications');
        await auth(u);
        await store.list('notifications');
      }
      if (every(opts.boardPollSec, t, off)) {
        await auth(u);
        if (i % 2 === 0) {
          hit('GET /leads (board)');
          await listLeadCards(ctx, u);
        } else {
          hit('GET /today');
          await today(ctx, u);
        }
      }
      // one agent keeps a chat open
      if (i === 1 && every(opts.chatPollSec, t, off)) {
        hit('GET /chats/:code');
        await auth(u);
        await store.list('messages');
      }
      if (i === 1 && every(30, t, off)) {
        hit('GET /chats');
        await auth(u);
        await chatInbox(ctx, u);
      }
      // calls: open the lead, then log the call
      if (u.role === 'agent' && perHour(opts.callsPerAgentPerHour, t + off * 13)) {
        const mine = (await listLeadCards(ctx, u)).filter((l) => !['won', 'lost'].includes(l.stage));
        const lead = mine[(t + i) % Math.max(1, mine.length)];
        if (lead) {
          hit('GET /leads/:code');
          await auth(u);
          await leadDetail(ctx, u, lead.code);
          hit('POST /leads/:code/calls');
          await auth(u);
          await logCall(ctx, u, lead.code, { outcome: ['no_answer', 'interested', 'thinking', 'call_back_later'][t % 4], note: 'sim' });
        }
      }
    }
    // inbound WhatsApp messages (1/3 new people)
    if (perHour(opts.inboundPerHour, t + 3)) {
      hit('POST /webhooks/whatsapp');
      waSeq++;
      const phone = waSeq % 3 === 0 ? `2126${String(10_000_000 + ++phoneSeq).slice(-8)}` : `2126${String(10_000_000 + Math.max(1, phoneSeq)).slice(-8)}`;
      await processWebhookPayload(ctx, {
        entry: [{ changes: [{ value: { contacts: [{ wa_id: phone, profile: { name: 'Sim' } }], messages: [{ id: `wamid.sim${waSeq}`, from: phone, timestamp: String(Math.floor(clock / 1000)), type: 'text', text: { body: 'hello' } }] } }] }],
      });
      // delivery statuses for an outgoing reply (3 receipts)
      for (let k = 0; k < 3; k++) hit('POST /webhooks/whatsapp (status)');
      await processWebhookPayload(ctx, { entry: [{ changes: [{ value: { statuses: [{ id: `wamid.none${waSeq}`, status: 'delivered' }] } }] }] });
    }
    if (perHour(opts.clicksPerHour, t + 5)) {
      hit('POST /public/wa-click');
      await createClick({ KV: kv as unknown as KVNamespace }, { utm_campaign: 'ramadan_promo' }, 'MA', new Date(clock), 'Africa/Casablanca');
    }
    if (perHour(opts.formsPerHour, t + 11)) {
      hit('POST /public/leads');
      const b = new Batch(store);
      await ingestLead(ctx, b, { source: 'form', phone: `07${String(10_000_000 + ++phoneSeq).slice(-8)}`, full_name: 'Form', attribution: 'form' });
      await b.commit();
    }
    // cron Worker (every minute; runs in its own isolate in production, see report)
    if (t % 60 === 0) {
      hit('cron (scheduled)');
      const m = Math.floor(t / 60);
      await runCron(ctx, m % 30 === 0 ? ['flush', 'reminders', 'stats'] : m % 5 === 0 ? ['flush', 'reminders'] : ['flush']);
    }
    if (pending.length) await Promise.all(pending.splice(0));
    if (t % 60 === 59) {
      readsPerMinute.push(fake.requests.reads - lastR);
      writesPerMinute.push(fake.requests.writes - lastW);
      lastR = fake.requests.reads;
      lastW = fake.requests.writes;
    }
  }
  void processReminders;
  return {
    opts,
    workerRequests: worker,
    workerTotal: Object.values(worker).reduce((a, b) => a + b, 0),
    sheetsReads: fake.requests.reads,
    sheetsWrites: fake.requests.writes,
    readsPerMinute,
    writesPerMinute,
    peakReadsPerMin: Math.max(...readsPerMinute),
    peakWritesPerMin: Math.max(...writesPerMinute),
    kvWrites: kv.ops.writes,
    kvReads: kv.ops.reads,
    kvLists: kv.ops.lists,
  };
}
