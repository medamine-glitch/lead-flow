import { DEFAULT_PRODUCT_COSTS, type ProductCosts } from './products';
import type { RowOf } from './tabs';

export type Lead = RowOf<'leads'>;
export type Message = RowOf<'messages'>;
export type CallLog = RowOf<'call_logs'>;
export type Note = RowOf<'notes'>;
export type Reminder = RowOf<'reminders'>;
export type Notification = RowOf<'notifications'>;
export type Deal = RowOf<'deals'>;
export type Payment = RowOf<'payments'>;
export type Expense = RowOf<'expenses'>;
export type Campaign = RowOf<'campaigns'>;
export type UserRow = RowOf<'users'>;
export type Stage = RowOf<'stages'>;
export type Outcome = RowOf<'outcomes'>;
export type DailyStat = RowOf<'daily_stats'>;
export type Activity = RowOf<'activity_log'>;
export type PushSub = RowOf<'push_subs'>;

export type Role = 'admin' | 'agent';
export type LeadSource = 'whatsapp' | 'form' | 'manual' | 'revendeur';
export type Attribution = 'code' | 'phone' | 'guessed' | 'ctwa' | 'form' | 'manual' | 'none';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  locale: string;
}

export const STAGE_IDS = {
  new: 'new',
  toCall: 'to_call',
  followUp: 'follow_up',
  won: 'won',
  lost: 'lost',
} as const;

export const DEFAULT_STAGES: Stage[] = [
  { id: 'new', name: 'New', order: 1, color: '#0ea5e9', kind: 'open' },
  { id: 'to_call', name: 'To call', order: 2, color: '#f59e0b', kind: 'open' },
  { id: 'follow_up', name: 'In follow-up', order: 3, color: '#8b5cf6', kind: 'open' },
  { id: 'won', name: 'Won', order: 4, color: '#10b981', kind: 'won' },
  { id: 'lost', name: 'Lost', order: 5, color: '#ef4444', kind: 'lost' },
];

export const OUTCOME_IDS = [
  'no_answer',
  'interested',
  'thinking',
  'call_back_later',
  'price_too_high',
  'didnt_like_service',
  'not_interested',
  'wrong_number',
  'became_client',
] as const;
export type OutcomeId = (typeof OUTCOME_IDS)[number] | (string & {});

export const DEFAULT_OUTCOMES: Outcome[] = [
  { id: 'no_answer', label: 'No answer', color: '#64748b', order: 1, active: true },
  { id: 'interested', label: 'Interested', color: '#10b981', order: 2, active: true },
  { id: 'thinking', label: 'Thinking', color: '#0ea5e9', order: 3, active: true },
  { id: 'call_back_later', label: 'Call back later', color: '#6366f1', order: 4, active: true },
  { id: 'price_too_high', label: 'Price too high', color: '#f59e0b', order: 5, active: true },
  { id: 'didnt_like_service', label: "Didn't like service", color: '#f97316', order: 6, active: true },
  { id: 'not_interested', label: 'Not interested', color: '#ef4444', order: 7, active: true },
  { id: 'wrong_number', label: 'Wrong number', color: '#991b1b', order: 8, active: true },
  { id: 'became_client', label: 'Became client', color: '#059669', order: 9, active: true },
];

export const LOST_REASONS = [
  'price_too_high',
  'didnt_like_service',
  'not_interested',
  'wrong_number',
  'unreachable',
  'chose_competitor',
  'other',
] as const;

export const EXPENSE_CATEGORIES = ['mafloor', 'delivery', 'tva', 'ads', 'telecom', 'travel', 'salaries', 'tools', 'rent', 'other'] as const;

/** Display names for expense categories. */
export const EXPENSE_LABELS: Record<string, string> = {
  mafloor: 'Mafloor (product cost)',
  delivery: 'Livraison',
  tva: 'TVA',
  ads: 'Publicité (ads)',
  telecom: 'Téléphone / opérateur',
  travel: 'Déplacement (voyage)',
  salaries: 'Salaires',
  tools: 'Outils / logiciels',
  rent: 'Loyer',
  other: 'Autre',
};

/** A cost that repeats every month (phone subscription, rent...). The cron adds one expense per month. */
export interface RecurringExpense {
  id: string;
  category: string;
  amount: number;
  day: number; // 1..28
  note: string;
  start: string; // YYYY-MM-DD, first month to charge
}
export const PAYMENT_METHODS = ['cash', 'transfer', 'card', 'cheque', 'other'] as const;

export type ReminderKind = 'followup' | 'retry' | 'callback' | 'uncalled_new' | 'max_attempts';
export type ReminderStatus = 'open' | 'done' | 'cancelled';

export interface ReminderRules {
  no_answer_retry_days: number[];
  max_attempts: number;
  thinking_days: number;
  interested_days: number;
  price_too_high_days: number;
  uncalled_new_agent_minutes: number;
  uncalled_new_admin_minutes: number;
}

export interface WorkingHours {
  start: string; // "09:00"
  end: string; // "19:00"
  days: number[]; // 0=Sun..6=Sat
}

/** Daily goals and points (Activity › Objectifs, and each agent's Today page). 0 = no target for that line. */
export interface GoalSettings {
  enabled: boolean;
  /** Fixed daily targets set by the admin. */
  calls: number;
  reached: number;
  orders: number;
  sales: number;
  /** Smart goals from each agent's workload: follow-ups due today/overdue, and new leads not called yet. */
  smart_followups: boolean;
  smart_new_leads: boolean;
  /** Points per action, and the bonus when every goal of the day is met. */
  points: { call: number; reached: number; followup: number; new_lead: number; order: number; sale: number; day_bonus: number };
}

export const DEFAULT_GOALS: GoalSettings = {
  enabled: true,
  calls: 30,
  reached: 10,
  orders: 0,
  sales: 0,
  smart_followups: true,
  smart_new_leads: true,
  points: { call: 1, reached: 2, followup: 3, new_lead: 3, order: 10, sale: 20, day_bonus: 30 },
};

export interface ResellerStatus {
  id: string;
  label: string;
  color: string;
}
/** 'active' is the status that counts as a working partner (inactivity alerts, totals). */
export interface WaWelcome {
  enabled: boolean;
  /** {nom} is replaced by the client's first name (or removed). */
  message: string;
  /** Public links of the photos (served from /api/media/<id>). */
  images: string[];
  /** Send the welcome again when nobody wrote for this many days. */
  repeat_days: number;
}

export const DEFAULT_RESELLER_STATUSES: ResellerStatus[] = [
  { id: 'new', label: 'Nouveau contact', color: '#64748b' },
  { id: 'no_answer', label: 'Pas de réponse', color: '#94a3b8' },
  { id: 'contacted', label: 'Contacté', color: '#3b82f6' },
  { id: 'interested', label: 'Intéressé', color: '#f59e0b' },
  { id: 'active', label: 'Partenaire actif', color: '#10b981' },
  { id: 'inactive', label: 'Inactif', color: '#9ca3af' },
  { id: 'not_interested', label: 'Pas intéressé', color: '#ef4444' },
];

export interface Settings {
  count_form_leads: boolean;
  /** Agents see every lead, follow-up and chat (small team); reminders go to every active user. */
  agents_see_all: boolean;
  /** Mafloor purchase prices used in Finance → Products. */
  product_costs: ProductCosts;
  recurring_expenses: RecurringExpense[];
  round_robin: boolean;
  default_assignee: string;
  timezone: string;
  currency: string;
  working_hours: WorkingHours;
  quiet_hours: { start: string; end: string };
  reminder_rules: ReminderRules;
  whatsapp_prefill: string;
  whatsapp_display_number: string;
  quick_replies: string[];
  /** Automatic WhatsApp welcome (text + photos) to a client who writes to us. */
  wa_welcome: WaWelcome;
  capi_enabled: boolean;
  daily_summary_time: string;
  public_api_key_version: number;
  rr_cursor: number;
  goals: GoalSettings;
  /** Alert admins when an active reseller has not ordered for this many days (0 = off). */
  reseller_alert_days: number;
  /** Statuses of revendeurs / poseurs (their own list, not the client stages). */
  reseller_statuses: ResellerStatus[];
  /** Google Sheet of resellers / installers read every 5 minutes (only rows changed in the sheet are applied). */
  reseller_sync: ResellerSyncSettings;
  /** Company details printed on quotes (devis). */
  quote: QuoteSettings;
  /** Last quote number used (the next quote gets this + 1). */
  quote_seq: number;
}

export interface QuoteSettings {
  company: string;
  city: string;
  /** Address line printed at the bottom. */
  address: string;
  /** Legal line: ICE, RC, IF, CNSS… */
  legal: string;
  phones: string;
  /** Logo as a small data URL (PNG/JPEG), '' = the company logo shipped with the app (/devis-logo.jpg). */
  logo: string;
  /** Main colour of the header bars (hex). */
  color: string;
  /** Description of the tiles printed on the first line (one item per line). */
  product_desc: string;
  /** Default selling prices HT. */
  price_tile: number;
  price_m2: number;
  price_plinthe: number;
  price_angle: number;
  delivery_price: number;
  pose_price_m2: number;
  tva_rate: number;
  /** Text under the totals (validity, payment terms…). */
  footer_note: string;
}

export const DEFAULT_QUOTE: QuoteSettings = {
  company: 'Mansi Equipement',
  city: '',
  address: 'MANSI, 17 Rue des Oranges, Rés. Le Sud, RDC Bureau N° 3, Aïn Sebaâ, Casablanca',
  legal: 'ICE 003927356000042 - RC 722595 - CNSS 6833000 - IF 71987811',
  phones: 'Fixe : 0529969494 / Tél : 0630300900',
  logo: '',
  color: '#e30613',
  product_desc: 'Dalle clipsable PVC\nDimensions : 40x40x1.8 (cm)\nPoids : 630 g unitaire\nRésistance : 20 T/m²\nAntidérapante\nTraitement anti-UV intégré\nRésiste aux hydrocarbures\nGarantie\nImportation Suisse',
  price_tile: 0,
  price_m2: 0,
  price_plinthe: 0,
  price_angle: 0,
  delivery_price: 0,
  pose_price_m2: 0,
  tva_rate: 20,
  footer_note: '',
};

export interface ResellerSyncSettings {
  enabled: boolean;
  url: string;
  tab: string;
  /** column name in the sheet -> field ('' = keep as info) */
  mapping: Record<string, string>;
  keep_extra: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  count_form_leads: true,
  agents_see_all: false,
  product_costs: DEFAULT_PRODUCT_COSTS,
  recurring_expenses: [],
  round_robin: true,
  default_assignee: '',
  timezone: 'Africa/Casablanca',
  currency: 'MAD',
  working_hours: { start: '09:00', end: '19:00', days: [1, 2, 3, 4, 5, 6] },
  quiet_hours: { start: '21:00', end: '08:00' },
  reminder_rules: {
    no_answer_retry_days: [1, 2, 4],
    max_attempts: 4,
    thinking_days: 2,
    interested_days: 1,
    price_too_high_days: 3,
    uncalled_new_agent_minutes: 60,
    uncalled_new_admin_minutes: 120,
  },
  whatsapp_prefill: "Hello! I'd like more information. [#CODE]",
  whatsapp_display_number: '212657061722',
  quick_replies: [
    'Hello! Thanks for contacting us. When is a good time to call you?',
    'We tried to call you, please let us know when you are available.',
    'Here is our price list. Do you have any questions?',
  ],
  wa_welcome: {
    enabled: false,
    message: 'Bonjour {nom} 👋\nMerci de nous avoir contacté ! Voici quelques photos de nos dalles. Un conseiller vous appelle très vite.',
    images: [],
    repeat_days: 7,
  },
  capi_enabled: false,
  daily_summary_time: '08:30',
  public_api_key_version: 1,
  rr_cursor: 0,
  goals: DEFAULT_GOALS,
  reseller_alert_days: 30,
  reseller_statuses: DEFAULT_RESELLER_STATUSES,
  quote: DEFAULT_QUOTE,
  quote_seq: 340, // last paper quote was N° 340-2026
  reseller_sync: { enabled: false, url: '', tab: '', mapping: {}, keep_extra: true },
};

/** Lead summary sent to the board (subset of columns, keeps payload small). */
export type LeadCard = Pick<
  Lead,
  | 'code' | 'full_name' | 'phone_e164' | 'source' | 'campaign' | 'ad_name' | 'stage' | 'last_outcome'
  | 'last_note' | 'call_attempts' | 'last_call_at' | 'next_followup_at' | 'assigned_to' | 'deal_value'
  | 'unread' | 'last_inbound_at' | 'returned_lead' | 'created_at' | 'updated_at' | 'city' | 'utm_source'
  | 'lost_reason' | 'archived' | 'service_interest' | 'surface'
>;

export const LEAD_CARD_FIELDS: (keyof LeadCard)[] = [
  'code', 'full_name', 'phone_e164', 'source', 'campaign', 'ad_name', 'stage', 'last_outcome', 'last_note',
  'call_attempts', 'last_call_at', 'next_followup_at', 'assigned_to', 'deal_value', 'unread', 'last_inbound_at',
  'returned_lead', 'created_at', 'updated_at', 'city', 'utm_source', 'lost_reason', 'archived', 'service_interest', 'surface',
];

export interface TimelineItem {
  kind: 'call' | 'note' | 'message' | 'activity' | 'reminder';
  at: string;
  id: string;
  user_id?: string;
  data: Record<string, unknown>;
}
