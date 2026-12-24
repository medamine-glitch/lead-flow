import { newId } from '../../shared/ids';
import type { Deal, Lead } from '../../shared/types';
import type { AppCtx } from '../context';
import type { SessionUser } from '../env';
import { badRequest, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { getLeadForUser } from './leads';

export type PurchaseHook = (ctx: AppCtx, lead: Lead, deal: Deal) => Promise<void>;
let purchaseHook: PurchaseHook | null = null;
export function setPurchaseHook(h: PurchaseHook): void {
  purchaseHook = h;
}

/**
 * Create a deal for a lead. status=won moves the lead to Won, sets deal_value and closes reminders.
 * A first payment is accepted only from admins (payments are finance data).
 */
export async function createDeal(
  ctx: AppCtx,
  user: SessionUser,
  input: { lead_code: string; title: string; amount: number; status: 'open' | 'won' | 'cancelled'; first_payment?: number; payment_method?: string },
): Promise<{ deal: Deal; lead: Lead }> {
  const lead = await getLeadForUser(ctx, user, input.lead_code);
  const nowIso = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const deal = b.append('deals', {
    id: newId('dl_'),
    lead_code: lead.code,
    title: input.title || lead.service_interest || 'Deal',
    amount: input.amount,
    status: input.status,
    user_id: lead.assigned_to || user.id,
    campaign: lead.campaign,
    source: lead.source,
    won_at: input.status === 'won' ? nowIso : '',
    created_at: nowIso,
    updated_at: nowIso,
  });
  const patch: Partial<Lead> = { deal_value: input.amount, updated_at: nowIso };
  if (input.status === 'won') {
    patch.stage = 'won';
    if (!lead.assigned_to && user.role !== 'admin') patch.assigned_to = user.id; // her sale: stays in her Won column
    patch.next_followup_at = '';
    patch.lost_reason = '';
    if (lead.stage !== 'won') {
      b.append('activity_log', { id: newId('a_'), lead_code: lead.code, user_id: user.id, kind: 'stage_changed', data: { from: lead.stage, to: 'won', amount: input.amount }, created_at: nowIso });
    }
    const reminders = await ctx.store.list('reminders');
    for (const r of reminders) if (r.lead_code === lead.code && r.status === 'open') b.update('reminders', r.id, { status: 'done', updated_at: nowIso });
  }
  b.append('activity_log', { id: newId('a_'), lead_code: lead.code, user_id: user.id, kind: 'deal_created', data: { deal_id: deal.id, amount: input.amount, status: input.status }, created_at: nowIso });
  if (input.first_payment && user.role === 'admin') {
    if (input.first_payment > input.amount) throw badRequest('payment exceeds deal amount');
    b.append('payments', { id: newId('p_'), deal_id: deal.id, lead_code: lead.code, amount: input.first_payment, method: input.payment_method || 'cash', paid_at: nowIso, note: '', user_id: user.id, created_at: nowIso });
  }
  b.update('leads', lead.code, patch);
  await b.commit();
  const updated = { ...lead, ...patch } as Lead;
  if (input.status === 'won' && purchaseHook) ctx.waitUntil(purchaseHook(ctx, updated, deal).catch(() => {}));
  return { deal, lead: updated };
}

export async function updateDeal(ctx: AppCtx, user: SessionUser, id: string, patch: Partial<Pick<Deal, 'title' | 'amount' | 'status'>>): Promise<Deal> {
  const deal = await ctx.store.get('deals', id);
  if (!deal) throw notFound('deal not found');
  await getLeadForUser(ctx, user, deal.lead_code);
  const nowIso = ctx.now().toISOString();
  const p: Partial<Deal> = { ...patch, updated_at: nowIso };
  if (patch.status === 'won' && deal.status !== 'won') p.won_at = nowIso;
  const b = new Batch(ctx.store);
  b.update('deals', id, p);
  if (patch.amount !== undefined) b.update('leads', deal.lead_code, { deal_value: patch.amount, updated_at: nowIso });
  await b.commit();
  return { ...deal, ...p };
}
