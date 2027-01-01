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
    // text settings stay text: a phone number saved in the sheet comes back as a number (212657061722)
    else if (typeof def === 'string' && (typeof val === 'number' || typeof val === 'boolean')) s[r.key] = String(val);
    else if (val !== null && val !== undefined && val !== '') s[r.key] = val;
  }
  const settings = s as unknown as Settings;
  // "Pas de réponse" was added to the revendeur statuses after some lists were saved: add it to those too
  if (Array.isArray(settings.reseller_statuses) && !settings.reseller_statuses.some((x) => x.id === 'no_answer')) {
    const at = settings.reseller_statuses.findIndex((x) => x.id === 'new') + 1;
    settings.reseller_statuses = [...settings.reseller_statuses];
    settings.reseller_statuses.splice(at, 0, { id: 'no_answer', label: 'Pas de réponse', color: '#94a3b8' });
  }
  if (ctx.env.APP_TIMEZONE && !rows.some((r) => r.key === 'timezone')) settings.timezone = ctx.env.APP_TIMEZONE;
  if (!settings.whatsapp_display_number && ctx.env.WHATSAPP_DISPLAY_NUMBER) settings.whatsapp_display_number = ctx.env.WHATSAPP_DISPLAY_NUMBER;
  return settings;
}
