import { describe, expect, it } from 'vitest';
import { alignToWorkingTime, bucketOf, isQuietTime, planAfterCall, snoozeUntil } from '../src/shared/reminders';
import { DEFAULT_SETTINGS } from '../src/shared/types';
import { zonedParts } from '../src/shared/time';

const S = { ...DEFAULT_SETTINGS, timezone: 'Africa/Casablanca' };
const TZ = 'Africa/Casablanca';
// Wednesday 2025-01-15 10:00 in Casablanca (UTC+1 in winter)
const WED_10 = new Date('2025-01-15T09:00:00Z');

function local(d: string | Date) {
  const z = zonedParts(typeof d === 'string' ? new Date(d) : d, TZ);
  return { wd: z.weekday, h: z.hour, m: z.minute, day: z.day };
}

describe('planAfterCall', () => {
  it('no_answer retries +1, +2, +4 days then asks keep trying / lost', () => {
    const p1 = planAfterCall({ outcome: 'no_answer', attemptsAfter: 1, currentStage: 'new', now: WED_10, settings: S });
    expect(p1).toMatchObject({ kind: 'retry', stage: 'to_call', askKeepTrying: false });
    expect(local(p1.dueAt!).day).toBe(16);
    const p2 = planAfterCall({ outcome: 'no_answer', attemptsAfter: 2, currentStage: 'to_call', now: WED_10, settings: S });
    expect(local(p2.dueAt!).day).toBe(17);
    expect(p2.stage).toBeUndefined(); // already in to_call
    const p3 = planAfterCall({ outcome: 'no_answer', attemptsAfter: 3, currentStage: 'to_call', now: WED_10, settings: S });
    expect(local(p3.dueAt!).day).toBe(20); // +4 days = Sunday 19 (non-working) -> Monday 20 at 09:00
    expect(local(p3.dueAt!).h).toBe(9);
    const p4 = planAfterCall({ outcome: 'no_answer', attemptsAfter: 4, currentStage: 'to_call', now: WED_10, settings: S });
    expect(p4.askKeepTrying).toBe(true);
  });

  it('interested +1d, thinking +2d and move to follow-up', () => {
    const i = planAfterCall({ outcome: 'interested', attemptsAfter: 1, currentStage: 'new', now: WED_10, settings: S });
    expect(i).toMatchObject({ stage: 'follow_up', kind: 'followup' });
    expect(local(i.dueAt!).day).toBe(16);
    const t = planAfterCall({ outcome: 'thinking', attemptsAfter: 1, currentStage: 'to_call', now: WED_10, settings: S });
    expect(local(t.dueAt!).day).toBe(17);
  });

  it('call_back_later uses the exact chosen time', () => {
    const at = '2025-01-18T17:30:00.000Z';
    const p = planAfterCall({ outcome: 'call_back_later', attemptsAfter: 1, currentStage: 'new', now: WED_10, settings: S, chosenAt: at });
    expect(p).toMatchObject({ kind: 'callback', dueAt: at });
  });

  it('became_client => Won + create deal; not_interested / wrong_number => confirm Lost', () => {
    expect(planAfterCall({ outcome: 'became_client', attemptsAfter: 1, currentStage: 'follow_up', now: WED_10, settings: S })).toMatchObject({ stage: 'won', createDeal: true, dueAt: null });
    expect(planAfterCall({ outcome: 'not_interested', attemptsAfter: 1, currentStage: 'new', now: WED_10, settings: S })).toMatchObject({ stage: 'lost', confirmLost: true, dueAt: null });
    expect(planAfterCall({ outcome: 'wrong_number', attemptsAfter: 1, currentStage: 'new', now: WED_10, settings: S })).toMatchObject({ stage: 'lost', confirmLost: true });
  });

  it('explicit null = no follow-up', () => {
    expect(planAfterCall({ outcome: 'interested', attemptsAfter: 1, currentStage: 'new', now: WED_10, settings: S, chosenAt: null })).toMatchObject({ dueAt: null, kind: null });
  });

  it('never moves a lead backwards', () => {
    expect(planAfterCall({ outcome: 'no_answer', attemptsAfter: 1, currentStage: 'follow_up', now: WED_10, settings: S }).stage).toBeUndefined();
  });
});

describe('working hours / quiet hours', () => {
  it('moves evening times to next morning and Sunday to Monday', () => {
    const evening = new Date('2025-01-15T20:30:00Z'); // 21:30 local
    expect(local(alignToWorkingTime(evening, S))).toMatchObject({ day: 16, h: 9, m: 0 });
    const early = new Date('2025-01-15T06:00:00Z'); // 07:00 local
    expect(local(alignToWorkingTime(early, S))).toMatchObject({ day: 15, h: 9 });
    const sunday = new Date('2025-01-19T11:00:00Z');
    expect(local(alignToWorkingTime(sunday, S))).toMatchObject({ wd: 1, h: 9 });
    expect(alignToWorkingTime(WED_10, S).getTime()).toBe(WED_10.getTime());
  });

  it('detects quiet hours across midnight', () => {
    expect(isQuietTime(new Date('2025-01-15T22:00:00Z'), S)).toBe(true); // 23:00
    expect(isQuietTime(new Date('2025-01-15T05:00:00Z'), S)).toBe(true); // 06:00
    expect(isQuietTime(WED_10, S)).toBe(false);
  });

  it('snooze presets', () => {
    expect(snoozeUntil('1h', WED_10, S)).toBe('2025-01-15T10:00:00.000Z');
    expect(local(snoozeUntil('tomorrow', WED_10, S))).toMatchObject({ day: 16, h: 9 });
    expect(() => snoozeUntil('nope', WED_10, S)).toThrow();
  });

  it('buckets for the Today view', () => {
    expect(bucketOf('2025-01-15T08:00:00Z', WED_10, TZ)).toBe('overdue');
    expect(bucketOf('2025-01-15T09:10:00Z', WED_10, TZ)).toBe('due_now');
    expect(bucketOf('2025-01-15T15:00:00Z', WED_10, TZ)).toBe('later_today');
    expect(bucketOf('2025-01-16T15:00:00Z', WED_10, TZ)).toBe('upcoming');
  });
});
