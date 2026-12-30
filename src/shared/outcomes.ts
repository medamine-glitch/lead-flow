import type { Outcome } from './types';

const norm = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Words that mean the same as one of the built-in results. Results imported from the website sheet
 * ("sr", "pas de réponse", "rappeler"…) are matched here so they are not shown twice in the call window.
 */
const SYNONYMS: [string, RegExp][] = [
  ['no_answer', /^(sr|nr|na|no answer|sans rep(onse)?|pas de rep(onse)?|ne repond pas|repond pas|pas repondu|repondeur|messagerie|injoignable|unreachable|occupe|busy|ferme|eteint|bip)$/],
  ['call_back_later', /^(a rappeler|rappeler|rappel|rappelle|call back|callback|call back later|recall|rappeler plus tard)$/],
  ['interested', /^(interesse|interessee|interested|int)$/],
  ['not_interested', /^(pas interesse|non interesse|pas interessee|not interested|ni|refus|refuse)$/],
  ['thinking', /^(reflechit|reflexion|il reflechit|thinking|hesite|va reflechir)$/],
  ['price_too_high', /^(cher|trop cher|prix eleve|price too high|price)$/],
  ['wrong_number', /^(faux num(ero)?|false num(ber)?|wrong number|numero incorrect|mauvais num(ero)?)$/],
];

/** The built-in result an imported status means, or '' when it is its own thing. */
export function canonicalOutcome(text: string): string {
  const t = norm(text);
  if (!t) return '';
  for (const [id, re] of SYNONYMS) if (re.test(t)) return id;
  return '';
}

/**
 * The results to offer in the call window: active ones, without duplicates (same label, or a synonym of a
 * built-in result that is itself offered). Hidden duplicates stay in the data, so old calls keep their label.
 */
export function pickableOutcomes(outcomes: Outcome[]): Outcome[] {
  const active = outcomes.filter((o) => o.active);
  const ids = new Set(active.map((o) => o.id));
  const seen = new Set<string>();
  const out: Outcome[] = [];
  for (const o of active) {
    const canon = canonicalOutcome(o.id.replace(/_/g, ' ')) || canonicalOutcome(o.label);
    if (canon && canon !== o.id && ids.has(canon)) continue;
    const key = norm(o.label);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(o);
  }
  return out;
}
