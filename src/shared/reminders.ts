import { addDays, inWindow, parseHM, zonedParts, zonedToUtc } from './time';
import type { ReminderKind, Settings } from './types';

export interface FollowupPlan {
  /** ISO date of the next follow-up, or null when no follow-up is needed. */
  dueAt: string | null;
  kind: ReminderKind | null;
  /** Max attempts reached: UI asks "keep trying or mark Lost?" */
  askKeepTrying: boolean;
  /** Stage to move to (undefined = keep current). */
  stage?: string;
  /** UI must confirm Lost and ask a lost reason. */
  confirmLost: boolean;
  /** UI must open the "create deal" dialog. */
  createDeal: boolean;
}

/**
 * Move a date into working hours (org timezone). If it falls before opening -> opening time same day;
 * after closing or on a non-working day -> opening time of the next working day.
 */
export function alignToWorkingTime(date: Date, settings: Pick<Settings, 'timezone' | 'working_hours'>): Date {
  const tz = settings.timezone;
  const wh = settings.working_hours;
  const s = parseHM(wh.start);
  const e = parseHM(wh.end);
  const startMin = s.h * 60 + s.m;
  const endMin = e.h * 60 + e.m;
  let d = date;
  for (let i = 0; i < 8; i++) {
    const z = zonedParts(d, tz);
    const minutes = z.hour * 60 + z.minute;
    const working = wh.days.length === 0 || wh.days.includes(z.weekday);
    if (working && minutes >= startMin && minutes < endMin) return d;
    if (working && minutes < startMin) return zonedToUtc(z.year, z.month, z.day, s.h, s.m, tz);
    // jump to the next day's opening
    const next = addDays(zonedToUtc(z.year, z.month, z.day, 12, 0, tz), 1);
    const nz = zonedParts(next, tz);
    d = zonedToUtc(nz.year, nz.month, nz.day, s.h, s.m, tz);
  }
  return d;
}

export function isQuietTime(date: Date, settings: Pick<Settings, 'timezone' | 'quiet_hours'>): boolean {
  return inWindow(date, settings.timezone, settings.quiet_hours.start, settings.quiet_hours.end);
}

export function isWorkingTime(date: Date, settings: Pick<Settings, 'timezone' | 'working_hours'>): boolean {
  return alignToWorkingTime(date, settings).getTime() === date.getTime();
}

const OPEN_STAGES_ORDER = ['new', 'to_call', 'follow_up'];

/**
 * Decide what happens after a call is logged.
 * @param attemptsAfter call attempts INCLUDING this call
 * @param chosenAt explicit date chosen by the user (overrides the default when given)
 */
export function planAfterCall(input: {
  outcome: string;
  attemptsAfter: number;
  currentStage: string;
  now: Date;
  chosenAt?: string | null;
  settings: Pick<Settings, 'timezone' | 'working_hours' | 'reminder_rules'>;
}): FollowupPlan {
  const { outcome, attemptsAfter, currentStage, now, chosenAt, settings } = input;
  const r = settings.reminder_rules;
  const plan: FollowupPlan = { dueAt: null, kind: null, askKeepTrying: false, confirmLost: false, createDeal: false };
  const promote = (to: string) => {
    // never move a lead backwards inside open stages, never leave won/lost implicitly
    const cur = OPEN_STAGES_ORDER.indexOf(currentStage);
    const next = OPEN_STAGES_ORDER.indexOf(to);
    if (cur === -1 || next > cur) plan.stage = to;
  };
  const inDays = (days: number) => alignToWorkingTime(addDays(now, days), settings).toISOString();

  switch (outcome) {
    case 'no_answer': {
      promote('to_call');
      if (attemptsAfter >= r.max_attempts) {
        plan.askKeepTrying = true;
        plan.kind = 'max_attempts';
        plan.dueAt = inDays(r.no_answer_retry_days[r.no_answer_retry_days.length - 1] ?? 4);
      } else {
        const idx = Math.min(attemptsAfter - 1, r.no_answer_retry_days.length - 1);
        plan.kind = 'retry';
        plan.dueAt = inDays(r.no_answer_retry_days[Math.max(0, idx)] ?? 1);
      }
      break;
    }
    case 'call_back_later':
      promote('follow_up');
      plan.kind = 'callback';
      plan.dueAt = chosenAt ?? inDays(1);
      break;
    case 'thinking':
      promote('follow_up');
      plan.kind = 'followup';
      plan.dueAt = inDays(r.thinking_days);
      break;
    case 'interested':
      promote('follow_up');
      plan.kind = 'followup';
      plan.dueAt = inDays(r.interested_days);
      break;
    case 'price_too_high':
      promote('follow_up');
      plan.kind = 'followup';
      plan.dueAt = inDays(r.price_too_high_days);
      break;
    case 'didnt_like_service':
      promote('follow_up');
      break;
    case 'not_interested':
    case 'wrong_number':
      plan.confirmLost = true;
      plan.stage = 'lost';
      break;
    case 'became_client':
      plan.createDeal = true;
      plan.stage = 'won';
      break;
    default:
      promote('follow_up');
      plan.kind = 'followup';
      plan.dueAt = inDays(1);
  }
  if (chosenAt !== undefined && outcome !== 'not_interested' && outcome !== 'wrong_number' && outcome !== 'became_client') {
    // explicit choice by the user always wins (null = "no follow-up")
    plan.dueAt = chosenAt;
    if (chosenAt && !plan.kind) plan.kind = 'followup';
    if (!chosenAt) plan.kind = null;
  }
  return plan;
}

/** Snooze presets. */
export function snoozeUntil(preset: '1h' | 'tomorrow' | string, now: Date, settings: Pick<Settings, 'timezone' | 'working_hours'>): string {
  if (preset === '1h') return new Date(now.getTime() + 3_600_000).toISOString();
  if (preset === 'tomorrow') {
    const z = zonedParts(addDays(now, 1), settings.timezone);
    const s = parseHM(settings.working_hours.start);
    return alignToWorkingTime(zonedToUtc(z.year, z.month, z.day, s.h, s.m, settings.timezone), settings).toISOString();
  }
  const d = new Date(preset);
  if (Number.isNaN(d.getTime())) throw new Error('invalid snooze date');
  return d.toISOString();
}

export type ReminderBucket = 'overdue' | 'due_now' | 'later_today' | 'upcoming';

/** Classify a due date for the Today view. "Due now" = within the next 30 minutes. */
export function bucketOf(dueAt: string, now: Date, tz: string): ReminderBucket {
  const due = new Date(dueAt).getTime();
  const n = now.getTime();
  if (due < n - 5 * 60_000) return 'overdue';
  if (due <= n + 30 * 60_000) return 'due_now';
  const z = zonedParts(now, tz);
  const endOfDay = zonedToUtc(z.year, z.month, z.day, 23, 59, tz).getTime();
  return due <= endOfDay ? 'later_today' : 'upcoming';
}
