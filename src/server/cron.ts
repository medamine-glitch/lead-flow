/**
 * Scheduled jobs. Run by the separate cron Worker (worker-cron/) every minute, or manually through
 * POST /api/internal/cron (header x-cron-secret) e.g. from a free external scheduler.
 *
 *  every minute : flush the write retry queue + the webhook replay queue (cheap KV reads when empty)
 *  every 5 min  : reminders -> notifications/push, uncalled-new escalation, daily morning summary
 *  every hour   : Meta Ads spend sync (minute 20, only when configured)
 *  every 5 min  : Google Sheets sync (minutes 2, 7, 12, ...; only when SYNC_* is configured)
 *  every 30 min : aggregate daily_stats (clicks from KV + leads/calls/deals/payments/expenses)
 */
import { addMinutes, dayKey, parseHM, zonedParts } from '../shared/time';
import { isQuietTime, isWorkingTime } from '../shared/reminders';
import { loadSettings, type AppCtx } from './context';
import { Batch } from './store/Store';
import { notify, type PushJob } from './services/notify';
import { sendPushes } from './services/push';
import { flushWebhookQueue } from './services/whatsapp';
import { isResellerLead } from './services/leads';

export type CronTask = 'flush' | 'reminders' | 'stats' | 'ads' | 'sync' | 'all';

export interface CronReport {
  flushed?: number;
  webhooks?: number;
  notified?: number;
  escalated?: number;
  summaries?: number;
  stats?: number;
  adSpend?: number;
  sync?: string;
  resellerAlerts?: number;
  resellerSheet?: string;
  errors: string[];
}

export function tasksForMinute(date: Date): CronTask[] {
  const m = date.getUTCMinutes();
  const t: CronTask[] = ['flush'];
  if (m % 5 === 0) t.push('reminders');
  if (m % 5 === 2) t.push('sync');
  if (m === 20) t.push('ads');
  if (m % 30 === 0) t.push('stats');
  return t;
}

export async function runCron(ctx: AppCtx, tasks: CronTask[]): Promise<CronReport> {
  const all = tasks.includes('all');
  const report: CronReport = { errors: [] };
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      report.errors.push(`${name}: ${(e as Error).message}`);
    }
  };
  if (all || tasks.includes('flush')) {
    await step('flush', async () => {
      report.flushed = await ctx.store.flushRetryQueue();
    });
    await step('webhooks', async () => {
      report.webhooks = await flushWebhookQueue(ctx);
    });
  }
  if (all || tasks.includes('reminders')) {
    await step('reminders', async () => {
      const r = await processReminders(ctx);
      Object.assign(report, r);
    });
    await step('summary', async () => {
      report.summaries = await dailySummary(ctx);
    });
  }
  if (all || tasks.includes('ads')) {
    await step('ads', async () => {
      const { metaAdsConfigured, syncMetaAdSpend } = await import('./services/metaAds');
      if (metaAdsConfigured(ctx.env)) {
        const res = await syncMetaAdSpend(ctx);
        report.adSpend = res.written;
        // the whole history of spend must be in the dashboard's daily stats (All time CAC / ROAS), not only the
        // recent days the 30-min stats step rebuilds: rebuild everything after a history import, and once.
        const FULL = 'stats:full-after-ads:v1';
        if (res.days > 30 || !(await ctx.env.KV.get(FULL))) {
          const { refreshDailyStats } = await import('./services/stats');
          await refreshDailyStats(ctx, { all: true });
          await ctx.env.KV.put(FULL, new Date().toISOString());
        }
      }
    });
  }
  if (all || tasks.includes('sync')) {
    await step('sync', async () => {
      const { sheetSyncConfigured, runSheetSync } = await import('./services/sheetSync');
      if (sheetSyncConfigured(ctx.env)) report.sync = await runSheetSync(ctx);
    });
    await step('reseller-sheet', async () => {
      const { syncResellerSheet } = await import('./services/resellers');
      const r = await syncResellerSheet(ctx);
      if (r) report.resellerSheet = r.error ? `error: ${r.error}` : `${r.changed} changed (${r.created} new, ${r.updated} updated)`;
    });
  }
  if (all || tasks.includes('stats')) {
    await step('stats', async () => {
      const { applyRecurringExpenses } = await import('./services/recurring');
      await applyRecurringExpenses(ctx);
      const { refreshDailyStats } = await import('./services/stats');
      const { normalizeManualSource } = await import('./services/leads');
      const moved = await normalizeManualSource(ctx); // typed-in leads are WhatsApp leads
      report.stats = await refreshDailyStats(ctx, moved ? { all: true } : {});
    });
    await step('resellers', async () => {
      if (isQuietTime(ctx.now(), await loadSettings(ctx))) return;
      const { resellerAlerts } = await import('./services/resellers');
      report.resellerAlerts = await resellerAlerts(ctx);
    });
  }
  return report;
}

/** Due reminders -> in-app notification + push (once). Uncalled new leads: assignee, then admins after N minutes. */
export async function processReminders(ctx: AppCtx): Promise<{ notified: number; escalated: number }> {
  const settings = await loadSettings(ctx);
  const now = ctx.now();
  const nowIso = now.toISOString();
  if (isQuietTime(now, settings)) return { notified: 0, escalated: 0 };
  const { reminders, leads, users } = await ctx.store.listMany(['reminders', 'leads', 'users'] as const);
  const byCode = new Map(leads.map((l) => [l.code, l]));
  const admins = users.filter((u) => u.active && u.role === 'admin');
  const team = users.filter((u) => u.active).map((u) => u.id);
  /** Who hears about a lead: its assignee, or the whole team when agents see all leads. */
  const recipients = (assignee: string) => (settings.agents_see_all ? [...new Set([assignee, ...team].filter(Boolean))] : assignee ? [assignee] : []);
  const working = isWorkingTime(now, settings);
  const b = new Batch(ctx.store);
  const pushes: PushJob[] = [];
  let notified = 0;
  let escalated = 0;

  for (const r of reminders) {
    if (r.status !== 'open' || r.due_at > nowIso) continue;
    const lead = byCode.get(r.lead_code);
    if (!lead || lead.archived || ['won', 'lost'].includes(lead.stage) || isResellerLead(lead)) {
      b.update('reminders', r.id, { status: 'cancelled', updated_at: nowIso });
      continue;
    }
    const name = lead.full_name || lead.phone_e164;
    const assignee = lead.assigned_to || r.user_id;
    if (r.kind === 'uncalled_new') {
      if (lead.call_attempts > 0) {
        b.update('reminders', r.id, { status: 'done', updated_at: nowIso });
        continue;
      }
      if (!working) continue; // only during working hours
      if (!r.notified_at && recipients(assignee).length) {
        for (const uid of recipients(assignee))
          notify(b, pushes, { user_id: uid, kind: 'uncalled', title: `⏰ Not called yet: ${name}`, body: `New lead waiting for ${settings.reminder_rules.uncalled_new_agent_minutes} min`, lead_code: lead.code, now: nowIso });
        b.update('reminders', r.id, { notified_at: nowIso, updated_at: nowIso });
        notified++;
      }
      const escalateAt = addMinutes(new Date(lead.created_at), settings.reminder_rules.uncalled_new_admin_minutes).toISOString();
      if (!r.escalated_at && nowIso >= escalateAt) {
        for (const a of admins) {
          if (a.id === assignee || settings.agents_see_all) continue; // already told
          notify(b, pushes, { user_id: a.id, kind: 'escalation', title: `🚨 Lead not called for ${Math.round(settings.reminder_rules.uncalled_new_admin_minutes / 60)} h: ${name}`, body: `Assigned to ${users.find((u) => u.id === assignee)?.name ?? 'nobody'}`, lead_code: lead.code, now: nowIso });
        }
        b.update('reminders', r.id, { escalated_at: nowIso, updated_at: nowIso });
        escalated++;
      }
      continue;
    }
    if (r.notified_at) continue;
    const label = r.kind === 'callback' ? 'Call back now' : r.kind === 'retry' ? 'Retry call' : r.kind === 'max_attempts' ? 'Last try, or mark Lost?' : 'Follow up';
    for (const uid of recipients(assignee))
      notify(b, pushes, {
        user_id: uid,
        kind: 'reminder',
        title: `📞 ${label}: ${name}`,
        body: [lead.last_outcome && `Last: ${lead.last_outcome.replace(/_/g, ' ')}`, lead.last_note].filter(Boolean).join(' · ') || lead.phone_e164,
        lead_code: lead.code,
        now: nowIso,
      });
    b.update('reminders', r.id, { notified_at: nowIso, updated_at: nowIso });
    notified++;
  }
  await b.commit();
  await sendPushes(ctx, pushes);
  return { notified, escalated };
}

/** Morning summary push (once per day per org, after daily_summary_time on working days). */
export async function dailySummary(ctx: AppCtx): Promise<number> {
  const settings = await loadSettings(ctx);
  const now = ctx.now();
  const z = zonedParts(now, settings.timezone);
  const at = parseHM(settings.daily_summary_time);
  if (z.hour * 60 + z.minute < at.h * 60 + at.m) return 0;
  if (settings.working_hours.days.length && !settings.working_hours.days.includes(z.weekday)) return 0;
  const flag = `summary:${dayKey(now, settings.timezone)}`;
  if (await ctx.env.KV.get(flag)) return 0;
  await ctx.env.KV.put(flag, '1', { expirationTtl: 2 * 86400 });

  const { today } = await import('./services/reminders');
  const users = (await ctx.store.list('users')).filter((u) => u.active);
  const b = new Batch(ctx.store);
  const pushes: PushJob[] = [];
  const nowIso = now.toISOString();
  for (const u of users) {
    const t = await today(ctx, { id: u.id, role: u.role as 'admin' | 'agent', name: u.name, email: u.email, sv: u.session_version }, { mine: u.role !== 'admin' && !settings.agents_see_all });
    const c = t.counts;
    if (c.overdue + c.due_now + c.later_today + c.uncalled + c.awaiting === 0) continue;
    notify(b, pushes, {
      user_id: u.id,
      kind: 'summary',
      title: `☀️ Good morning ${u.name.split(' ')[0]}`,
      body: `${c.overdue} overdue · ${c.due_now + c.later_today} to call today · ${c.uncalled} new not called · ${c.awaiting} chats waiting`,
      now: nowIso,
    });
  }
  await b.commit();
  await sendPushes(ctx, pushes, { ignoreQuietHours: true });
  return pushes.length;
}
