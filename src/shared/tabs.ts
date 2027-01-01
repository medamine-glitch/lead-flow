/**
 * Spreadsheet schema. One tab per entity; row 1 = headers; first column = key.
 * Column order here IS the column order in the sheet. Only append new columns at the end
 * (the SheetsStore maps by header name, so re-ordering in the sheet is tolerated, but
 * appending keeps old rows aligned).
 *
 * Types: s = string, n = number, b = boolean, j = JSON (stored as text), d = ISO datetime (string)
 */
export type ColType = 's' | 'n' | 'b' | 'j' | 'd';

export const TABS = {
  leads: {
    key: 'code',
    appendOnly: false,
    cols: {
      code: 's', full_name: 's', phone_e164: 's', phone_raw: 's', email: 's', city: 's',
      service_interest: 's', source: 's', campaign: 's', utm_source: 's', utm_medium: 's',
      utm_campaign: 's', utm_content: 's', utm_term: 's', ad_name: 's', fbclid: 's', fbp: 's',
      fbc: 's', landing_page: 's', referrer: 's', attribution: 's', stage: 's', last_outcome: 's',
      last_note: 's', call_attempts: 'n', last_call_at: 'd', next_followup_at: 'd', assigned_to: 's',
      deal_value: 'n', lost_reason: 's', first_message_at: 'd', last_inbound_at: 'd',
      last_outbound_at: 'd', unread: 'n', returned_lead: 'b', archived: 'b', created_at: 'd',
      updated_at: 'd', ctwa_clid: 's', surface: 'n', client_ua: 's',
    },
  },
  messages: {
    key: 'wa_message_id',
    // rows are appended; only `status`/`error` are updated by delivery receipts
    appendOnly: false,
    cols: {
      wa_message_id: 's', lead_code: 's', direction: 's', type: 's', body: 's', media_ref: 'j',
      status: 's', sent_by: 's', error: 's', created_at: 'd',
    },
  },
  call_logs: {
    key: 'id',
    appendOnly: true,
    cols: { id: 's', lead_code: 's', user_id: 's', outcome: 's', note: 's', next_followup_at: 'd', created_at: 'd' },
  },
  notes: {
    key: 'id',
    appendOnly: true,
    cols: { id: 's', lead_code: 's', user_id: 's', body: 's', created_at: 'd' },
  },
  reminders: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', lead_code: 's', user_id: 's', due_at: 'd', kind: 's', status: 's', note: 's',
      notified_at: 'd', escalated_at: 'd', created_at: 'd', updated_at: 'd',
    },
  },
  notifications: {
    key: 'id',
    appendOnly: false,
    cols: { id: 's', user_id: 's', kind: 's', title: 's', body: 's', lead_code: 's', read: 'b', created_at: 'd' },
  },
  deals: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', lead_code: 's', title: 's', amount: 'n', status: 's', user_id: 's', campaign: 's',
      source: 's', won_at: 'd', created_at: 'd', updated_at: 'd', items: 'j',
    },
  },
  payments: {
    key: 'id',
    appendOnly: true,
    cols: {
      id: 's', deal_id: 's', lead_code: 's', amount: 'n', method: 's', paid_at: 'd', note: 's',
      user_id: 's', created_at: 'd',
    },
  },
  expenses: {
    key: 'id',
    appendOnly: true,
    cols: {
      id: 's', category: 's', amount: 'n', campaign: 's', date: 's', note: 's', user_id: 's',
      created_at: 'd',
    },
  },
  campaigns: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', name: 's', platform: 's', utm_campaign: 's', status: 's', budget: 'n',
      created_at: 'd', updated_at: 'd',
    },
  },
  users: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', email: 's', name: 's', role: 's', password_hash: 's', active: 'b',
      session_version: 'n', phone: 's', locale: 's', created_at: 'd', updated_at: 'd',
    },
  },
  stages: {
    key: 'id',
    appendOnly: false,
    cols: { id: 's', name: 's', order: 'n', color: 's', kind: 's' },
  },
  outcomes: {
    key: 'id',
    appendOnly: false,
    cols: { id: 's', label: 's', color: 's', order: 'n', active: 'b' },
  },
  settings: {
    key: 'key',
    appendOnly: false,
    cols: { key: 's', value: 'j', updated_at: 'd' },
  },
  daily_stats: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', date: 's', campaign: 's', clicks: 'n', wa_leads: 'n', form_leads: 'n',
      manual_leads: 'n', calls: 'n', contacts: 'n', won: 'n', revenue: 'n', booked: 'n',
      expenses: 'n', ad_spend: 'n', updated_at: 'd',
    },
  },
  activity_log: {
    key: 'id',
    appendOnly: true,
    cols: { id: 's', lead_code: 's', user_id: 's', kind: 's', data: 'j', created_at: 'd' },
  },
  /** History of the orders sheet (Feuille 1): every row added, edited or removed, the cells that changed (old ->
   *  new) and who edited the sheet around that time (Google Drive version history). Written by the sheet sync. */
  /** Supplier (Mafloor) settlements: each row = one time the supplier paid our profit for a list of orders (deals).
   *  An order is settled when its deal id is in a row that is not cancelled. */
  supplier_settlements: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', deal_ids: 'j', orders: 'n', sold: 'n', cost: 'n', profit: 'n', note: 's', cancelled: 'b', user_id: 's',
      created_at: 'd',
    },
  },
  sheet_changes: {
    key: 'id',
    appendOnly: true,
    cols: {
      id: 's', sheet: 's', kind: 's', line: 'n', row_key: 's', lead_code: 's', label: 's', changes: 'j', editors: 'j',
      since: 'd', detected_at: 'd',
    },
  },
  /** Orders entered in the app. They wait here ("pending") until an admin approves them; approval appends the order
   *  to the orders sheet (Feuille 1), and the sheet sync then imports it like any other order. */
  orders: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', lead_code: 's', status: 's', order_status: 's', date: 's', full_name: 's', phone: 's', city: 's',
      address: 's', colors: 'j', tiles: 'n', plinthes: 'n', angles: 'n', mafloor: 'n', delivery: 'n', prix_final: 'n',
      avance: 'n', tva: 'n', pose: 'b', pose_price: 'n', pose_cost: 'n', pay_mode: 's', ref: 's', note: 's', created_by: 's', created_at: 'd', reviewed_by: 's',
      reviewed_at: 'd', review_note: 's', updated_at: 'd', reseller_id: 's',
    },
  },
  push_subs: {
    key: 'id',
    appendOnly: false,
    cols: { id: 's', user_id: 's', endpoint: 's', p256dh: 's', auth: 's', active: 'b', created_at: 'd' },
  },
  /** Resellers (revendeurs): company data, their own prices and their own portal login (separate from staff users). */
  resellers: {
    key: 'id',
    appendOnly: false,
    cols: {
      id: 's', name: 's', company: 's', phone_e164: 's', phone_raw: 's', email: 's', city: 's', address: 's', ice: 's',
      lead_code: 's', status: 's', price_tile: 'n', price_plinthe: 'n', price_angle: 'n', delivery_included: 'b', note: 's',
      portal: 'b', password_hash: 's', session_version: 'n', last_login_at: 'd', alerted_at: 'd', extra: 'j',
      created_at: 'd', updated_at: 'd', category: 's',
    },
  },
} as const satisfies Record<string, { key: string; appendOnly: boolean; cols: Record<string, ColType> }>;

export type TabName = keyof typeof TABS;
export const TAB_NAMES = Object.keys(TABS) as TabName[];

type TypeOf<C> = C extends 'n' ? number : C extends 'b' ? boolean : C extends 'j' ? unknown : string;
type Cols<T extends TabName> = (typeof TABS)[T]['cols'];
export type RowOf<T extends TabName> = { -readonly [K in keyof Cols<T>]: TypeOf<Cols<T>[K]> };

export function columnsOf(tab: TabName): string[] {
  return Object.keys(TABS[tab].cols);
}
export function keyOf(tab: TabName): string {
  return TABS[tab].key;
}

/** Column letter for a 0-based index (0 -> A, 26 -> AA). */
export function colLetter(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Convert a raw sheet cell into the typed value. */
export function parseCell(type: ColType, v: unknown): unknown {
  if (v === undefined || v === null) v = '';
  switch (type) {
    case 'n': {
      if (v === '') return 0;
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? n : 0;
    }
    case 'b':
      return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1';
    case 'j':
      if (v === '') return null;
      if (typeof v !== 'string') return v;
      try {
        return JSON.parse(v);
      } catch {
        return v;
      }
    default:
      return String(v);
  }
}

/** Convert a typed value to a sheet cell (RAW input, never a formula). */
export function toCell(type: ColType, v: unknown): string | number | boolean {
  if (v === undefined || v === null) return '';
  switch (type) {
    case 'n':
      return typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0;
    case 'b':
      return Boolean(v);
    case 'j':
      return typeof v === 'string' ? v : JSON.stringify(v);
    default:
      return String(v);
  }
}

export function rowFromValues<T extends TabName>(tab: T, headers: string[], values: unknown[]): RowOf<T> {
  const cols = TABS[tab].cols as Record<string, ColType>;
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(cols)) {
    const idx = headers.indexOf(name);
    out[name] = parseCell(cols[name], idx >= 0 ? values[idx] : '');
  }
  return out as RowOf<T>;
}

export function valuesFromRow(tab: TabName, headers: string[], row: Record<string, unknown>): (string | number | boolean)[] {
  const cols = TABS[tab].cols as Record<string, ColType>;
  return headers.map((h) => (h in cols ? toCell(cols[h], row[h]) : ''));
}

export function emptyRow<T extends TabName>(tab: T): RowOf<T> {
  const cols = TABS[tab].cols as Record<string, ColType>;
  const out: Record<string, unknown> = {};
  for (const [k, t] of Object.entries(cols)) out[k] = t === 'n' ? 0 : t === 'b' ? false : t === 'j' ? null : '';
  return out as RowOf<T>;
}
