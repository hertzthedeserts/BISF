import { addDays, addMonths, advanceCycle, CycleInput, eatMonth, GRACE_DAYS, paymentState } from './billing-cycle';

const d = (s: string) => new Date(s);
const trial = (over: Partial<CycleInput> = {}): CycleInput => ({
  status: 'TRIALING', trialEndsAt: d('2026-11-15T10:00:00Z'), currentPeriodStart: null, currentPeriodEnd: null,
  cancelAtPeriodEnd: false, hasPendingPlan: false, ...over,
});

describe('addMonths', () => {
  it('keeps the day, clamping at month end', () => {
    expect(addMonths(d('2026-01-31T00:00:00Z'), 1).toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(addMonths(d('2028-01-31T00:00:00Z'), 1).toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(addMonths(d('2026-11-15T10:00:00Z'), 2).toISOString()).toBe('2027-01-15T10:00:00.000Z');
  });
});

describe('advanceCycle', () => {
  it('does nothing during the trial', () => {
    expect(advanceCycle(trial(), d('2026-11-10T00:00:00Z')).periods).toEqual([]);
  });

  it('starts the first period exactly when the trial ends', () => {
    const r = advanceCycle(trial(), d('2026-11-15T10:00:00Z'));
    expect(r.started).toBe(true);
    expect(r.periods).toEqual([{ start: d('2026-11-15T10:00:00Z'), end: d('2026-12-15T10:00:00Z'), switchesPlan: false }]);
  });

  it('catches up every missed period, applying a pending plan only at the first boundary', () => {
    const r = advanceCycle(trial({ hasPendingPlan: true }), d('2027-02-20T00:00:00Z'));
    expect(r.periods.map((p) => [p.start.toISOString().slice(0, 10), p.switchesPlan])).toEqual([
      ['2026-11-15', true], ['2026-12-15', false], ['2027-01-15', false], ['2027-02-15', false],
    ]);
    expect(r.currentPeriodEnd!.toISOString().slice(0, 10)).toBe('2027-03-15');
  });

  it('rolls an active subscription at period end, not before', () => {
    const active: CycleInput = { ...trial(), status: 'ACTIVE', currentPeriodStart: d('2026-11-15T10:00:00Z'), currentPeriodEnd: d('2026-12-15T10:00:00Z') };
    expect(advanceCycle(active, d('2026-12-15T09:59:59Z')).periods).toEqual([]);
    expect(advanceCycle(active, d('2026-12-15T10:00:00Z')).periods).toHaveLength(1);
  });

  it('cancels at the end of the trial or period instead of billing again', () => {
    expect(advanceCycle(trial({ cancelAtPeriodEnd: true }), d('2026-12-01T00:00:00Z'))).toMatchObject({ cancelled: true, periods: [] });
    const active: CycleInput = { ...trial(), status: 'ACTIVE', cancelAtPeriodEnd: true, currentPeriodStart: d('2026-11-15T10:00:00Z'), currentPeriodEnd: d('2026-12-15T10:00:00Z') };
    const r = advanceCycle(active, d('2027-03-01T00:00:00Z'));
    expect(r).toMatchObject({ cancelled: true, periods: [] });
    expect(r.cancelledAt).toEqual(d('2026-12-15T10:00:00Z'));
  });

  it('never touches a cancelled subscription', () => {
    expect(advanceCycle({ ...trial(), status: 'CANCELLED' }, d('2030-01-01T00:00:00Z')).periods).toEqual([]);
  });
});

describe('paymentState', () => {
  const now = d('2026-12-20T00:00:00Z');
  it('ACTIVE with nothing overdue', () => expect(paymentState('ACTIVE', [d('2026-12-22T00:00:00Z')], now)).toMatchObject({ status: 'ACTIVE', restricted: false }));
  it('PAST_DUE but not restricted during the grace period', () => {
    expect(paymentState('ACTIVE', [d('2026-12-18T00:00:00Z')], now)).toMatchObject({ status: 'PAST_DUE', restricted: false });
  });
  it('restricted once the grace period is over', () => {
    const due = addDays(now, -GRACE_DAYS - 1);
    expect(paymentState('ACTIVE', [due], now)).toMatchObject({ status: 'PAST_DUE', restricted: true });
  });
  it('trials are never restricted; cancelled always is', () => {
    expect(paymentState('TRIALING', [], now).restricted).toBe(false);
    expect(paymentState('CANCELLED', [], now).restricted).toBe(true);
  });
});

describe('eatMonth', () => {
  it('uses Nairobi month boundaries', () => {
    const m = eatMonth(d('2026-11-30T22:30:00Z')); // already 1 Dec in Nairobi
    expect(m.start.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(m.end.toISOString()).toBe('2026-12-31T21:00:00.000Z');
  });
});
