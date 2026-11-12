import { DEFAULT_SETTINGS, type Settings } from '../shared/types';
import type { Env } from './env';
import type { Store } from './store/Store';

export interface AppCtx {
  env: Env;
  store: Store;
  now: () => Date;
  /** Run work after the response is sent (ctx.waitUntil). */
  waitUntil: (p: Promise<unknown>) => void;
}

export async function loadSettings(ctx: AppCtx): Promise<Settings> {
  const rows = await ctx.store.list('settings');
  const s: Record<string, unknown> = structuredClone(DEFAULT_SETTINGS) as unknown as Record<string, unknown>;
  for (const r of rows) {
    if (!(r.key in s)) continue;
    const def = s[r.key];
    const val = r.value;
    if (def && typeof def === 'object' && !Array.isArray(def) && val && typeof val === 'object') s[r.key] = { ...(def as object), ...(val as object) };
    else if (val !== null && val !== undefined && val !== '') s[r.key] = val;
  }
  const settings = s as unknown as Settings;
  if (ctx.env.APP_TIMEZONE && !rows.some((r) => r.key === 'timezone')) settings.timezone = ctx.env.APP_TIMEZONE;
  if (!settings.whatsapp_display_number && ctx.env.WHATSAPP_DISPLAY_NUMBER) settings.whatsapp_display_number = ctx.env.WHATSAPP_DISPLAY_NUMBER;
  return settings;
}
