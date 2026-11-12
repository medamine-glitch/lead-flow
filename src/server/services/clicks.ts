/**
 * WhatsApp click tracking. A click is NOT a lead: nothing is written to Sheets.
 *
 * Default backend: KV. One KV write per click (`click:<CODE>`, TTL 48 h) whose metadata
 * {d: day, c: campaign, t: epoch} lets the cron count clicks with KV list, so no extra counter writes.
 * KV's free tier allows 1,000 writes/day, i.e. roughly 900 clicks/day after the app's own writes.
 *
 * Optional backend: Cloudflare D1 (also free: 100k rows written/day). Bind a D1 database as
 * `CLICKS_DB` and clicks go there instead, with no other change. See README "Scaling clicks".
 */
import { randomCode } from '../../shared/ids';
import { NO_CAMPAIGN, statId } from '../../shared/metrics';
import type { Tracking } from '../../shared/schemas';
import { dayKey } from '../../shared/time';

export const CLICK_TTL_SECONDS = 48 * 3600;

export interface ClickRecord extends Partial<Tracking> {
  code: string;
  country: string;
  ts: string;
}

export interface ClickEnv {
  KV: KVNamespace;
  CLICKS_DB?: D1Database;
}

interface Meta {
  d: string;
  c: string;
  t: number;
}

interface ClickBackend {
  exists(code: string): Promise<boolean>;
  put(rec: ClickRecord, meta: Meta): Promise<void>;
  get(code: string): Promise<ClickRecord | null>;
  /** metadata of all live clicks (last 48 h) */
  all(nowSec: number): Promise<Meta[]>;
  /** most recent clicks since `sinceSec` */
  recent(sinceSec: number): Promise<(Meta & { code: string })[]>;
}

function kvBackend(kv: KVNamespace): ClickBackend {
  const list = async () => {
    const out: (Meta & { code: string })[] = [];
    let cursor: string | undefined;
    do {
      const page = await kv.list<Meta>({ prefix: 'click:', cursor });
      for (const k of page.keys) if (k.metadata) out.push({ ...k.metadata, code: k.name.slice(6) });
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return out;
  };
  return {
    exists: async (code) => !!(await kv.get(`click:${code}`)),
    put: (rec, meta) => kv.put(`click:${rec.code}`, JSON.stringify(rec), { expirationTtl: CLICK_TTL_SECONDS, metadata: meta }),
    get: async (code) => (await kv.get(`click:${code}`, 'json')) as ClickRecord | null,
    all: async () => list(),
    recent: async (since) => (await list()).filter((m) => (m.t ?? 0) >= since),
  };
}

let d1Ready: Promise<unknown> | null = null;
function d1Backend(db: D1Database): ClickBackend {
  d1Ready ??= db.exec('CREATE TABLE IF NOT EXISTS clicks (code TEXT PRIMARY KEY, day TEXT, campaign TEXT, ts INTEGER, data TEXT); CREATE INDEX IF NOT EXISTS clicks_ts ON clicks(ts);');
  const ready = () => d1Ready!;
  return {
    exists: async (code) => {
      await ready();
      return !!(await db.prepare('SELECT 1 FROM clicks WHERE code = ?').bind(code).first());
    },
    put: async (rec, meta) => {
      await ready();
      await db.prepare('INSERT INTO clicks (code, day, campaign, ts, data) VALUES (?, ?, ?, ?, ?)').bind(rec.code, meta.d, meta.c, meta.t, JSON.stringify(rec)).run();
    },
    get: async (code) => {
      await ready();
      const row = await db.prepare('SELECT data FROM clicks WHERE code = ? AND ts >= ?').bind(code, Math.floor(Date.now() / 1000) - CLICK_TTL_SECONDS).first<{ data: string }>();
      return row ? (JSON.parse(row.data) as ClickRecord) : null;
    },
    all: async (nowSec) => {
      await ready();
      await db.prepare('DELETE FROM clicks WHERE ts < ?').bind(nowSec - CLICK_TTL_SECONDS).run(); // TTL cleanup
      const r = await db.prepare('SELECT day AS d, campaign AS c, ts AS t FROM clicks').all<Meta>();
      return r.results;
    },
    recent: async (since) => {
      await ready();
      const r = await db.prepare('SELECT code, day AS d, campaign AS c, ts AS t FROM clicks WHERE ts >= ? ORDER BY ts DESC LIMIT 50').bind(since).all<Meta & { code: string }>();
      return r.results;
    },
  };
}

function backend(env: ClickEnv): ClickBackend {
  return env.CLICKS_DB ? d1Backend(env.CLICKS_DB) : kvBackend(env.KV);
}

export async function createClick(env: ClickEnv, tracking: Partial<Tracking>, country: string, now: Date, tz: string): Promise<ClickRecord> {
  const be = backend(env);
  let code = '';
  for (let i = 0; i < 5; i++) {
    const c = randomCode(5);
    if (!(await be.exists(c))) {
      code = c;
      break;
    }
  }
  if (!code) throw new Error('could not allocate click code');
  const rec: ClickRecord = { ...tracking, code, country, ts: now.toISOString() };
  await be.put(rec, { d: dayKey(now, tz), c: tracking.campaign || tracking.utm_campaign || '', t: Math.floor(now.getTime() / 1000) });
  return rec;
}

export async function getClick(env: ClickEnv, code: string): Promise<ClickRecord | null> {
  return backend(env).get(code);
}

/** Click counts per statId(day, campaign). */
export async function countClicks(env: ClickEnv, now = new Date()): Promise<{ counts: Record<string, number>; days: Set<string> }> {
  const counts: Record<string, number> = {};
  const days = new Set<string>();
  for (const m of await backend(env).all(Math.floor(now.getTime() / 1000))) {
    const id = statId(m.d, m.c || NO_CAMPAIGN);
    counts[id] = (counts[id] ?? 0) + 1;
    days.add(m.d);
  }
  return { counts, days };
}

/**
 * Best-effort attribution when a message arrives WITHOUT a code (visitor deleted it): if every click
 * of the last `windowMin` minutes belongs to the same campaign, return the most recent one (flagged
 * "guessed" by the caller). Ambiguous => null.
 */
export async function guessRecentClick(env: ClickEnv, now: Date, windowMin = 10): Promise<ClickRecord | null> {
  const recent = await backend(env).recent(Math.floor(now.getTime() / 1000) - windowMin * 60);
  if (recent.length === 0) return null;
  const campaigns = new Set(recent.map((k) => k.c ?? ''));
  if (campaigns.size !== 1 || [...campaigns][0] === '') return null;
  recent.sort((a, b) => (b.t ?? 0) - (a.t ?? 0));
  return getClick(env, recent[0].code);
}

export function buildWhatsappUrl(number: string, prefill: string, code: string | null): string {
  const digits = number.replace(/\D/g, '');
  const text = code ? (prefill.includes('[#CODE]') ? prefill.replace('[#CODE]', `[#${code}]`) : `${prefill} [#${code}]`) : prefill.replace(/\s*\[#CODE\]/, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
