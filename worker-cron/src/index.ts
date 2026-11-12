/**
 * LeadFlow cron Worker (free plan Cron Trigger, every minute).
 * Pages Functions cannot have cron triggers, so this tiny Worker shares the same server code and
 * bindings (same KV namespace, same secrets) and runs the jobs directly: no HTTP hop, no extra
 * Functions request.
 */
import '../../src/server/hooks';
import type { AppCtx } from '../../src/server/context';
import { runCron, tasksForMinute } from '../../src/server/cron';
import type { Env } from '../../src/server/env';
import { getStore } from '../../src/server/store';

export default {
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const store = await getStore(env);
    const app: AppCtx = { env, store, now: () => new Date(), waitUntil: (p) => ctx.waitUntil(p) };
    const report = await runCron(app, tasksForMinute(new Date(event.scheduledTime)));
    if (report.errors.length) console.error('cron errors', report.errors.join(' | '));
  },

  // Optional manual trigger: GET /?secret=CRON_SECRET&tasks=all
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (!env.CRON_SECRET || url.searchParams.get('secret') !== env.CRON_SECRET) return new Response('not found', { status: 404 });
    const store = await getStore(env);
    const app: AppCtx = { env, store, now: () => new Date(), waitUntil: (p) => ctx.waitUntil(p) };
    const tasks = (url.searchParams.get('tasks') ?? 'all').split(',') as Parameters<typeof runCron>[1];
    return Response.json(await runCron(app, tasks));
  },
};
