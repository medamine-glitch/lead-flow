import { z } from 'zod';

const str = (max = 200) => z.string().trim().max(max);
const optStr = (max = 200) => str(max).optional().default('');
const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'invalid date');

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});

export const trackingSchema = z.object({
  utm_source: optStr(),
  utm_medium: optStr(),
  utm_campaign: optStr(),
  utm_content: optStr(),
  utm_term: optStr(),
  ad_name: optStr(),
  ad_id: optStr(),
  campaign: optStr(),
  fbclid: optStr(500),
  fbp: optStr(200),
  fbc: optStr(500),
  landing_page: optStr(1000),
  referrer: optStr(1000),
  /** visitor's browser, taken by the server from the request header (a value in the body is overwritten) */
  client_ua: optStr(400),
});
export type Tracking = z.infer<typeof trackingSchema>;

export const publicLeadSchema = trackingSchema.extend({
  full_name: str(120).min(1),
  phone: str(40).min(6),
  email: z.string().trim().email().max(200).optional().or(z.literal('')).default(''),
  city: optStr(80),
  service_interest: optStr(200),
  message: optStr(1000),
  /** honeypot: real visitors never fill it (hidden field); bots get a fake success */
  website: z.string().max(1000).optional().default(''),
});

export const waClickSchema = trackingSchema.extend({
  website: z.string().max(1000).optional().default(''),
});

export const manualLeadSchema = z.object({
  full_name: optStr(120), // WhatsApp leads: the name is often unknown at first, asked after the first call
  phone: str(40).min(6),
  email: z.string().trim().email().max(200).optional().or(z.literal('')).default(''),
  city: optStr(80),
  service_interest: optStr(200),
  campaign: optStr(),
  source: z.enum(['manual', 'form', 'whatsapp']).default('whatsapp'),
  assigned_to: optStr(),
  note: optStr(1000),
});

export const leadPatchSchema = z
  .object({
    full_name: str(120),
    email: z.string().trim().email().max(200).or(z.literal('')),
    city: str(80),
    service_interest: str(200),
    surface: z.number().min(0).max(100000),
    campaign: str(),
    stage: str(40),
    assigned_to: str(),
    deal_value: z.number().min(0).max(1e9),
    lost_reason: str(80),
    archived: z.boolean(),
  })
  .partial()
  .extend({ expected_updated_at: z.string().optional() });

export const callLogSchema = z.object({
  outcome: str(60).min(1),
  note: optStr(500),
  /** undefined = use default rule, null = no follow-up, ISO = explicit */
  next_followup_at: isoDate.nullable().optional(),
  lost_reason: optStr(80),
  keep_trying: z.boolean().optional(),
});

export const noteSchema = z.object({ body: str(2000).min(1) });

export const reminderCreateSchema = z.object({
  lead_code: str(20).min(1),
  due_at: isoDate,
  note: optStr(300),
  user_id: optStr(),
});

export const snoozeSchema = z.object({ until: z.union([z.literal('1h'), z.literal('tomorrow'), isoDate]) });

export const dealSchema = z.object({
  lead_code: str(20).min(1),
  title: optStr(200),
  amount: z.number().min(0).max(1e9),
  status: z.enum(['open', 'won', 'cancelled']).default('won'),
  first_payment: z.number().min(0).max(1e9).optional(),
  payment_method: optStr(20),
});

export const dealPatchSchema = z.object({
  title: str(200),
  amount: z.number().min(0).max(1e9),
  status: z.enum(['open', 'won', 'cancelled']),
}).partial();

export const paymentSchema = z.object({
  deal_id: str(40).min(1),
  amount: z.number().positive().max(1e9),
  method: optStr(20),
  paid_at: isoDate.optional(),
  note: optStr(300),
});

export const expenseSchema = z.object({
  category: str(40).min(1),
  amount: z.number().positive().max(1e9),
  campaign: optStr(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: optStr(300),
});

export const campaignSchema = z.object({
  name: str(120).min(1),
  platform: z.enum(['meta', 'google', 'tiktok', 'other']).default('meta'),
  utm_campaign: str(120).min(1),
  status: z.enum(['active', 'paused', 'ended']).default('active'),
  budget: z.number().min(0).max(1e9).default(0),
});

export const userCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: str(120).min(1),
  role: z.enum(['admin', 'agent']),
  password: z.string().min(8).max(200),
  phone: optStr(40),
});

export const userPatchSchema = z.object({
  name: str(120),
  role: z.enum(['admin', 'agent']),
  active: z.boolean(),
  password: z.string().min(8).max(200),
  phone: str(40),
  locale: z.enum(['en', 'fr', 'ar']),
}).partial();

export const sendMessageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), body: str(4096).min(1) }),
  z.object({
    kind: z.literal('template'),
    name: str(200).min(1),
    language: str(20).min(2),
    params: z.array(str(500)).max(10).default([]),
  }),
]);

export const stageSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]{2,40}$/),
  name: str(60).min(1),
  order: z.number().int(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  kind: z.enum(['open', 'won', 'lost']),
});

export const outcomeSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]{2,40}$/),
  label: str(60).min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  order: z.number().int(),
  active: z.boolean(),
});

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

export const rangeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
