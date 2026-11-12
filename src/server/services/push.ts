import type { AppCtx } from '../context';
import type { PushJob } from './notify';

/** Send web pushes after the response (implemented in phase 7). */
export function dispatchPushes(ctx: AppCtx, jobs: PushJob[]): void {
  if (jobs.length === 0) return;
  ctx.waitUntil(Promise.resolve());
}
