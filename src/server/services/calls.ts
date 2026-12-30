import { newId } from '../../shared/ids';
import { planAfterCall, type FollowupPlan } from '../../shared/reminders';
import type { Lead } from '../../shared/types';
import { loadSettings, type AppCtx } from '../context';
import type { SessionUser } from '../env';
import { badRequest, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { getLeadForUser, isResellerLead } from './leads';

export interface LogCallInput {
  outcome: string;
  note: string;
  /** undefined = default rule, null = no follow-up, ISO = explicit */
  next_followup_at?: string | null;
  lost_reason?: string;
  keep_trying?: boolean;
}

/**
 * Log a call: append call_logs, increment attempts (fresh read), update the lead's situation,
 * resolve open reminders, schedule the next one and apply stage rules. ONE Sheets write.
 */
export async function logCall(ctx: AppCtx, user: SessionUser, code: string, input: LogCallInput): Promise<{ lead: Lead; plan: FollowupPlan; call_id: string }> {
  await getLeadForUser(ctx, user, code);
  const outcomes = await ctx.store.list('outcomes');
  if (!outcomes.some((o) => o.id === input.outcome)) throw badRequest('unknown outcome');
  const fresh = await ctx.store.getFresh('leads', code);
  if (!fresh) throw notFound('lead not found');
  const settings = await loadSettings(ctx);
  const now = ctx.now();
  const nowIso = now.toISOString();
  const attempts = (fresh.call_attempts || 0) + 1;

  const planned = planAfterCall({
    outcome: input.outcome,
    attemptsAfter: input.keep_trying ? Math.min(attempts, settings.reminder_rules.max_attempts - 1) : attempts,
    currentStage: fresh.stage,
    now,
    chosenAt: input.next_followup_at,
    settings,
  });
  // revendeurs / poseurs: no follow-up reminders, no stage moves (they have their own status)
  const plan: FollowupPlan = isResellerLead(fresh) ? { ...planned, dueAt: null, kind: null, askKeepTrying: false, stage: undefined } : planned;

  const b = new Batch(ctx.store);
  const callId = newId('c_');
  b.append('call_logs', {
    id: callId,
    lead_code: code,
    user_id: user.id,
    outcome: input.outcome,
    note: input.note,
    next_followup_at: plan.dueAt ?? '',
    created_at: nowIso,
  });

  // the call resolves every open reminder of this lead
  const reminders = await ctx.store.list('reminders');
  for (const r of reminders) {
    if (r.lead_code === code && r.status === 'open') b.update('reminders', r.id, { status: 'done', updated_at: nowIso });
  }
  const assignee = fresh.assigned_to || user.id;
  if (plan.dueAt) {
    b.append('reminders', {
      id: newId('r_'),
      lead_code: code,
      user_id: assignee,
      due_at: plan.dueAt,
      kind: plan.kind ?? 'followup',
      status: 'open',
      note: input.note.slice(0, 200),
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  const patch: Partial<Lead> = {
    call_attempts: attempts,
    last_outcome: input.outcome,
    last_call_at: nowIso,
    next_followup_at: plan.dueAt ?? '',
    assigned_to: assignee,
    updated_at: nowIso,
  };
  if (input.note) patch.last_note = input.note.slice(0, 200);
  if (plan.stage && plan.stage !== fresh.stage) {
    patch.stage = plan.stage;
    if (plan.stage === 'lost') patch.lost_reason = input.lost_reason || input.outcome;
    b.append('activity_log', {
      id: newId('a_'),
      lead_code: code,
      user_id: user.id,
      kind: 'stage_changed',
      data: { from: fresh.stage, to: plan.stage, by: 'call_rule', outcome: input.outcome, lost_reason: patch.lost_reason ?? '' },
      created_at: nowIso,
    });
  }
  b.update('leads', code, patch);
  await b.commit();
  return { lead: { ...fresh, ...patch } as Lead, plan, call_id: callId };
}
