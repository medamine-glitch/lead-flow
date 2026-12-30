import { describe, expect, it } from 'vitest';
import { canonicalOutcome, pickableOutcomes } from '../src/shared/outcomes';
import { DEFAULT_OUTCOMES } from '../src/shared/types';

describe('call results without duplicates', () => {
  it('maps imported statuses to the built-in result', () => {
    expect(canonicalOutcome('SR')).toBe('no_answer');
    expect(canonicalOutcome('Pas de réponse')).toBe('no_answer');
    expect(canonicalOutcome('à rappeler')).toBe('call_back_later');
    expect(canonicalOutcome('done 12/03')).toBe('');
  });
  it('hides synonyms and same labels, keeps the rest', () => {
    const extra = [
      { id: 'sr', label: 'sr', color: '#000', order: 20, active: true },
      { id: 'rappeler', label: 'rappeler', color: '#000', order: 21, active: true },
      { id: 'no_answer_2', label: 'No answer', color: '#000', order: 22, active: true },
      { id: 'done_livre', label: 'done livré', color: '#000', order: 23, active: true },
    ];
    const ids = pickableOutcomes([...DEFAULT_OUTCOMES, ...extra]).map((o) => o.id);
    expect(ids).toEqual([...DEFAULT_OUTCOMES.map((o) => o.id), 'done_livre']);
    // without the built-in one, the imported one stays
    expect(pickableOutcomes([extra[0]]).map((o) => o.id)).toEqual(['sr']);
  });
});
