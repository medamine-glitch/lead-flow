import type { GoalSettings, Settings } from '../../shared/types';
import { dayKey, parseHM, zonedToUtc } from '../../shared/time';
import { loadSettings, type AppCtx } from '../context';

/**
 * Daily goals and points ("game" for the team).
 *
 * Goals of a day for one agent:
 *  - "Appels du jour": the follow-ups and new leads below merged into one list of clients to call (target varies
 *    every day); the admin's fixed calls target applies only when both automatic goals are off;
 *  - fixed targets set by the admin (Settings › Objectifs): people reached, orders sent, sales;
 *  - smart goals from the agent's own workload:
 *      follow-ups = reminders of their leads due that day or overdue, still open at the start of the day
 *                   (or due during it); done = closed that day;
 *      new leads  = their leads never called yet (stage New / To call, arrived before the end of the work day);
 *                   done = first call made that day.
 * Points: per call, per person reached, per follow-up / new lead handled by the agent, per order, per sale, and
 * a bonus when every goal of the day is met. Streak = working days in a row with every goal met. Everything is
 * recomputed from the data (nothing stored), so changing the settings re-scores past days too.
 */

const NOT_CONTACTED = ['no_answer', 'wrong_number'];
const OPEN_STAGES = ['new', 'to_call'];
const DAY = 86_400_000;

export type GoalKey = 'calls' | 'reached' | 'followups' | 'new_leads' | 'orders' | 'sales';
export interface Goal {
  key: GoalKey;
  target: number;
  done: number;
  met: boolean;
  smart: boolean;
  /** calls goal: how many of the target were left over from previous days */
  late?: number;
}
export interface TodoLead {
  code: string;
  name: string;
  phone: string;
  /** left over from a previous day */
  late?: boolean;
}
export interface DayScore {
  user_id: string;
  name: string;
  day: string;
  goals: Goal[];
  all_met: boolean;
  points: number;
  breakdown: { calls: number; reached: number; followups: number; new_leads: number; orders: number; sales: number; bonus: number };
  /** what is left to do today (smart goals): lead codes, so the agent can open them */
  todo: { followups: TodoLead[]; new_leads: TodoLead[] };
}

type Data = Awaited<ReturnType<typeof loadData>>;

async function loadData(ctx: AppCtx) {
  return ctx.store.listMany(['users', 'leads', 'call_logs', 'reminders', 'orders', 'deals'] as const);
}

function dayBounds(day: string, settings: Settings) {
  const [y, m, d] = day.split('-').map(Number);
  const start = zonedToUtc(y, m, d, 0, 0, settings.timezone);
  const end = zonedToUtc(y, m, d, 23, 59, settings.timezone).getTime() + 60_000;
  const we = parseHM(settings.working_hours.end);
  const workEnd = zonedToUtc(y, m, d, we.h, we.m, settings.timezone).getTime();
  return { start: start.getTime(), end, workEnd };
}

function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(day + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
}

function isWorkingDay(day: string, settings: Settings): boolean {
  return settings.working_hours.days.includes(new Date(day + 'T12:00:00Z').getUTCDay());
}

/** Indexes built once per request. */
function index(t: Data, tz: string) {
  const callsByUserDay = new Map<string, typeof t.call_logs>();
  const firstCall = new Map<string, { at: number; user_id: string }>();
  for (const c of t.call_logs) {
    const k = `${c.user_id}|${dayKey(c.created_at, tz)}`;
    (callsByUserDay.get(k) ?? callsByUserDay.set(k, []).get(k)!).push(c);
    const at = Date.parse(c.created_at);
    const f = firstCall.get(c.lead_code);
    if (!f || at < f.at) firstCall.set(c.lead_code, { at, user_id: c.user_id });
  }
  const leads = new Map(t.leads.map((l) => [l.code, l]));
  return { callsByUserDay, firstCall, leads };
}

export function scoreDay(t: Data, ix: ReturnType<typeof index>, settings: Settings, userId: string, day: string): DayScore {
  const g: GoalSettings = { ...settings.goals, points: { ...settings.goals.points } };
  const tz = settings.timezone;
  const { start, end, workEnd } = dayBounds(day, settings);
  const calls = ix.callsByUserDay.get(`${userId}|${day}`) ?? [];
  const reached = calls.filter((c) => !NOT_CONTACTED.includes(c.outcome)).length;
  const calledToday = new Set(calls.map((c) => c.lead_code));
  const live = start <= Date.now() && Date.now() < end; // the day being played right now
  const orders = t.orders.filter((o) => o.created_by === userId && o.status !== 'rejected' && dayKey(o.created_at, tz) === day).length;
  const sales = t.deals.filter((d) => d.user_id === userId && d.status === 'won' && d.won_at && dayKey(d.won_at, tz) === day).length;

  // smart: follow-ups of this agent's leads (one per lead)
  const fuDone = new Set<string>();
  const fuLeft = new Set<string>();
  const fuDoneByMe = new Set<string>();
  const lateSet = new Set<string>(); // should have been called before this day
  if (g.smart_followups) {
    for (const r of t.reminders) {
      const lead = ix.leads.get(r.lead_code);
      if (!lead || lead.archived || lead.source === 'revendeur') continue;
      if (lead.assigned_to !== userId && r.user_id !== userId && lead.assigned_to !== '') continue; // hers, or nobody's yet
      if (r.status === 'cancelled' || !r.due_at || Date.parse(r.due_at) >= end || Date.parse(r.created_at) >= end) continue;
      const closedAt = r.status === 'done' ? Date.parse(r.updated_at) : Infinity;
      if (closedAt < start) continue; // already handled before this day
      if (Date.parse(r.due_at) < start) lateSet.add(r.lead_code);
      if (closedAt < end) {
        fuDone.add(r.lead_code);
        if (calledToday.has(r.lead_code)) fuDoneByMe.add(r.lead_code);
      } else fuLeft.add(r.lead_code);
    }
    for (const c of fuDone) fuLeft.delete(c);
  }

  // smart: new leads never called (first call made this day = done)
  const nlDone: string[] = [];
  const nlLeft: string[] = [];
  if (g.smart_new_leads) {
    for (const l of t.leads) {
      if ((l.assigned_to !== userId && l.assigned_to !== '') || l.archived || l.source === 'revendeur') continue;
      const created = Date.parse(l.created_at);
      if (!(created < Math.min(end, workEnd))) continue; // arrived after the work day: tomorrow's job
      const f = ix.firstCall.get(l.code);
      if (f && f.at < start) {
        // called before, still in New / To call with no call-back planned: still to call today (live day only,
        // the stage of past days is not known)
        if (!live || !OPEN_STAGES.includes(l.stage) || fuDone.has(l.code) || fuLeft.has(l.code)) continue;
        if (calledToday.has(l.code)) nlDone.push(l.code);
        else nlLeft.push(l.code);
        lateSet.add(l.code);
        continue;
      }
      if (f && f.at < end) {
        if (f.user_id === userId) nlDone.push(l.code);
        if (created < start) lateSet.add(l.code);
        continue;
      }
      // still uncalled at the end of that day: called later (past day), or never called and still open
      if (f || OPEN_STAGES.includes(l.stage)) nlLeft.push(l.code);
      if (created < start && nlLeft.at(-1) === l.code) lateSet.add(l.code);
    }
  }

  const goals: Goal[] = [];
  const fixed = (key: GoalKey, target: number, done: number) => target > 0 && goals.push({ key, target, done, met: done >= target, smart: false });
  // "Appels du jour": the clients this agent has to call that day (call-backs due or late + new leads never
  // called), each counted once; done = handled that day. The fixed calls target is used only when both
  // automatic goals are off.
  const handled = (c: string) => fuDone.has(c) || nlDone.includes(c) || calledToday.has(c);
  if (g.smart_followups || g.smart_new_leads) {
    const todo = new Set([...fuDone, ...fuLeft, ...nlDone, ...nlLeft]);
    const done = [...todo].filter(handled).length;
    const late = [...todo].filter((c) => lateSet.has(c)).length;
    if (todo.size > 0) goals.push({ key: 'calls', target: todo.size, done, met: done >= todo.size, smart: true, late });
  } else fixed('calls', g.calls, calls.length);
  fixed('reached', g.reached, reached);
  fixed('orders', g.orders, orders);
  fixed('sales', g.sales, sales);

  const allMet = goals.length > 0 && goals.every((x) => x.met) && calls.length + orders + sales > 0;
  const p = g.points;
  const breakdown = {
    calls: calls.length * p.call,
    reached: reached * p.reached,
    followups: fuDoneByMe.size * p.followup,
    new_leads: nlDone.length * p.new_lead,
    orders: orders * p.order,
    sales: sales * p.sale,
    bonus: allMet ? p.day_bonus : 0,
  };
  return {
    user_id: userId,
    name: t.users.find((u) => u.id === userId)?.name ?? '',
    day,
    goals,
    all_met: allMet,
    points: Object.values(breakdown).reduce((a, b) => a + b, 0),
    breakdown,
    todo: {
      followups: [...fuLeft].filter((c) => !handled(c)).map((c) => todoLead(ix, c, lateSet)).sort((a, b) => Number(!!b.late) - Number(!!a.late)),
      new_leads: nlLeft.filter((c) => !handled(c) && !fuLeft.has(c)).map((c) => todoLead(ix, c, lateSet)).sort((a, b) => Number(!!b.late) - Number(!!a.late)),
    },
  };
}

function todoLead(ix: ReturnType<typeof index>, code: string, lateSet?: Set<string>): TodoLead {
  const l = ix.leads.get(code);
  return { code, name: l?.full_name ?? '', phone: l?.phone_e164 ?? '', late: lateSet?.has(code) || undefined };
}

/** Players: active agents, plus active admins who have leads assigned or made calls (small teams). */
/** Goals and points are for the agents only; admins (the owners) are not scored. */
function players(t: Data): { id: string; name: string }[] {
  return t.users.filter((u) => u.active && u.role === 'agent').map((u) => ({ id: u.id, name: u.name }));
}

function streak(t: Data, ix: ReturnType<typeof index>, settings: Settings, userId: string, today: string, todayMet: boolean): number {
  let n = todayMet ? 1 : 0;
  for (let i = 1, d = shiftDay(today, -1); i <= 120; i++, d = shiftDay(d, -1)) {
    const met = scoreDay(t, ix, settings, userId, d).all_met;
    if (met) n++;
    else if (isWorkingDay(d, settings)) break; // a missed working day ends the streak; days off are skipped
  }
  return n;
}

/**
 * Goals for one day: every player (admin) or only the asking agent, each with points and streak, plus the team
 * ranking for the week (since Monday) and the month.
 */
export async function goalsReport(ctx: AppCtx, day: string, onlyUser?: string) {
  const settings = await loadSettings(ctx);
  const tz = settings.timezone;
  const now = ctx.now();
  const today = dayKey(now, tz);
  const t = await loadData(ctx);
  const ix = index(t, tz);
  const all = players(t);
  const people = (onlyUser ? all.filter((p) => p.id === onlyUser).concat(all.some((p) => p.id === onlyUser) ? [] : [{ id: onlyUser, name: t.users.find((u) => u.id === onlyUser)?.name ?? '' }]) : all).map((p) => {
    const s = scoreDay(t, ix, settings, p.id, day);
    return { ...s, streak: day === today ? streak(t, ix, settings, p.id, today, s.all_met) : undefined };
  });

  const monday = shiftDay(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const monthStart = day.slice(0, 8) + '01';
  const rank = (from: string) =>
    all
      .map((p) => {
        let points = 0;
        let days = 0;
        for (let d = from; d <= day; d = shiftDay(d, 1)) {
          const s = scoreDay(t, ix, settings, p.id, d);
          points += s.points;
          if (s.all_met) days++;
        }
        return { user_id: p.id, name: p.name, points, days_met: days };
      })
      .sort((a, b) => b.points - a.points || b.days_met - a.days_met || a.name.localeCompare(b.name));

  return {
    day,
    today,
    enabled: settings.goals.enabled,
    points: settings.goals.points,
    people,
    ranking: { week: rank(monday), month: rank(monthStart), weekFrom: monday, monthFrom: monthStart },
  };
}
