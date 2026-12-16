export interface Env {
  KV: KVNamespace;
  /** optional D1 database for click codes (lifts the KV 1k writes/day cap) */
  CLICKS_DB?: D1Database;
  ASSETS?: Fetcher;

  STORE_DRIVER?: 'sheets' | 'memory';
  APP_TIMEZONE?: string;
  DEFAULT_COUNTRY_CODE?: string;
  PUBLIC_CORS_ORIGINS?: string;
  /** Public base URL when served behind a proxy/tunnel (e.g. https://xxxx.trycloudflare.com). Optional. */
  PUBLIC_URL?: string;
  WHATSAPP_GRAPH_VERSION?: string;
  WHATSAPP_DISPLAY_NUMBER?: string;

  PUBLIC_API_KEY_SALT: string;
  SESSION_SECRET: string;
  CRON_SECRET: string;

  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_BUSINESS_ACCOUNT_ID?: string;

  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_PRIVATE_KEY?: string;
  GOOGLE_SHEET_ID?: string;

  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;

  META_PIXEL_ID?: string;
  META_CAPI_TOKEN?: string;

  /** Meta Ads spend sync: ad account id (act_123... or 123...) + token with ads_read (falls back to WHATSAPP_ACCESS_TOKEN). */
  META_ADS_ACCOUNT_ID?: string;
  META_ADS_TOKEN?: string;
  /** Multiply Meta spend by this to convert the ad account currency to the CRM currency (default 1). */
  META_SPEND_FX_RATE?: string;

  /** Google Sheets sync run by the cron Worker every 5 min (see services/sheetSync.ts). Orders tab name, its spreadsheet
   *  (link or id; default GOOGLE_SHEET_ID), website form spreadsheet (link or id) and its tab (default Sheet1). */
  SYNC_ORDERS_TAB?: string;
  SYNC_ORDERS_SHEET?: string;
  SYNC_LANDING_SHEET?: string;
  SYNC_LANDING_TAB?: string;

  /** PBKDF2 iterations for NEW hashes (existing hashes carry their own count). */
  PBKDF2_ITERATIONS?: string;
}

export interface SessionUser {
  id: string;
  role: 'admin' | 'agent';
  name: string;
  email: string;
  sv: number; // session version (bump to revoke)
}
