import { isQuietTime } from '../../shared/reminders';
import { sha256Hex } from '../lib/crypto';
import { sendPush, type VapidKeys } from '../lib/webpush';
import { loadSettings, type AppCtx } from '../context';
import { Batch } from '../store/Store';
import type { PushJob } from './notify';

export function vapidFromEnv(env: AppCtx['env']): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'mailto:admin@example.com' };
}

/**
 * Send web pushes. Skipped during quiet hours, except urgent ones (the in-app notification is still stored).
 * Dead subscriptions (404/410) are deactivated in one batched write.
 */
export async function sendPushes(ctx: AppCtx, jobs: PushJob[], opts: { ignoreQuietHours?: boolean } = {}): Promise<{ sent: number; skipped: number }> {
  const vapid = vapidFromEnv(ctx.env);
  if (!vapid || jobs.length === 0) return { sent: 0, skipped: jobs.length };
  const all = jobs;
  if (!opts.ignoreQuietHours && isQuietTime(ctx.now(), await loadSettings(ctx))) jobs = jobs.filter((j) => j.urgent);
  if (jobs.length === 0) return { sent: 0, skipped: all.length };
  const subs = (await ctx.store.list('push_subs')).filter((s) => s.active);
  const gone = new Set<string>();
  let sent = 0;
  await Promise.all(
    jobs.flatMap((job) =>
      subs
        .filter((s) => s.user_id === job.user_id)
        .map(async (s) => {
          try {
            const r = await sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, { title: job.title, body: job.body, url: job.url, tag: job.tag }, vapid);
            if (r === 'gone') gone.add(s.id);
            if (r === 'ok') sent++;
          } catch {
            /* network error: ignore, next notification will retry */
          }
        }),
    ),
  );
  if (gone.size) {
    const b = new Batch(ctx.store);
    for (const id of gone) b.update('push_subs', id, { active: false });
    await b.commit();
  }
  return { sent, skipped: all.length - jobs.length };
}

/** Fire-and-forget after the response. */
export function dispatchPushes(ctx: AppCtx, jobs: PushJob[]): void {
  if (jobs.length === 0) return;
  ctx.waitUntil(sendPushes(ctx, jobs).catch(() => {}));
}

export async function subscribe(ctx: AppCtx, userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<void> {
  const id = (await sha256Hex(sub.endpoint)).slice(0, 24);
  const existing = await ctx.store.get('push_subs', id);
  const b = new Batch(ctx.store);
  if (existing) b.update('push_subs', id, { user_id: userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, active: true });
  else b.append('push_subs', { id, user_id: userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, active: true, created_at: ctx.now().toISOString() });
  await b.commit();
}

export async function unsubscribe(ctx: AppCtx, endpoint: string): Promise<void> {
  const id = (await sha256Hex(endpoint)).slice(0, 24);
  if (!(await ctx.store.get('push_subs', id))) return;
  const b = new Batch(ctx.store);
  b.update('push_subs', id, { active: false });
  await b.commit();
}
