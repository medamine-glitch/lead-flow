import { describe, expect, it } from 'vitest';
import { ISOLATE_FACTOR, LIMITS, extrapolate } from '../scripts/budget-report';
import { simulate } from '../scripts/budgetSim';

describe('request budget (4 users, busy hour, real services)', () => {
  it(
    'stays well under every free-tier limit',
    async () => {
      const r = await simulate({ minutes: 20 });
      const d = extrapolate(r);
      // "well under": at most half of each limit
      expect(d.workerPerDay).toBeLessThan(LIMITS.workerPerDay / 2);
      expect(d.sheetsReadsPerMinWorst).toBeLessThan(LIMITS.sheetsReadsPerMin / 2);
      expect(r.peakReadsPerMin).toBeLessThan(LIMITS.sheetsReadsPerMin / 2);
      expect(d.sheetsWritesPerMinPeak).toBeLessThan(LIMITS.sheetsWritesPerMin / 2);
      expect(d.kvWritesPerDay).toBeLessThan(LIMITS.kvWritesPerDay);
      expect(ISOLATE_FACTOR).toBeGreaterThanOrEqual(3);
    },
    120_000,
  );
});
