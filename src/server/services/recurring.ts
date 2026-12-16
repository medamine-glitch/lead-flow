/**
 * Monthly repeating expenses (phone/operator subscription, rent, salaries...).
 * Rules live in settings.recurring_expenses. Each month, on or after the rule's day, one expense row is
 * appended with a fixed id (rec_<rule>_<YYYYMM>), so running this again never charges a month twice.
 */
import type { RecurringExpense } from '../../shared/types';
import { dayKey } from '../../shared/time';
import { loadSettings, type AppCtx } from '../context';
import { Batch } from '../store/Store';

export function recurringId(ruleId: string, month: string): string {
  return `rec_${ruleId}_${month.replace('-', '')}`;
}

/** Months (YYYY-MM) from the rule's start up to today that are due (today's month only once its day has come). */
export function dueMonths(rule: RecurringExpense, today: string): string[] {
  const out: string[] = [];
  let [y, m] = rule.start.slice(0, 7).split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  for (let i = 0; i < 120 && (y < ty || (y === ty && m <= tm)); i++) {
    const day = Math.min(Math.max(rule.day, 1), 28);
    const isCurrent = y === ty && m === tm;
    const firstMonth = i === 0 && Number(rule.start.slice(8, 10)) > day;
    if (!(isCurrent && td < day) && !firstMonth) out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

export async function applyRecurringExpenses(ctx: AppCtx): Promise<number> {
  const settings = await loadSettings(ctx);
  const rules = settings.recurring_expenses ?? [];
  if (!rules.length) return 0;
  const today = dayKey(ctx.now(), settings.timezone);
  const existing = new Set((await ctx.store.list('expenses')).map((e) => e.id));
  const b = new Batch(ctx.store);
  let added = 0;
  for (const r of rules) {
    for (const month of dueMonths(r, today)) {
      const id = recurringId(r.id, month);
      if (existing.has(id)) continue;
      const day = String(Math.min(Math.max(r.day, 1), 28)).padStart(2, '0');
      b.append('expenses', { id, category: r.category, amount: r.amount, campaign: '', date: `${month}-${day}`, note: r.note ? `${r.note} (monthly)` : 'monthly', user_id: '', created_at: ctx.now().toISOString() });
      added++;
    }
  }
  await b.commit();
  return added;
}
