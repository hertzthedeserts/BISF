// Subscription lifecycle rules. Pure functions, unit tested (billing-cycle.spec.ts).
//
// TRIALING ──trial ends──▶ ACTIVE (first monthly period starts, invoice raised)
//    │                        │  ▲
//    │                        │  └── overdue invoice paid
//    │                        ▼
//    │                     PAST_DUE (an invoice is past its due date)
//    │                        │ after GRACE_DAYS more: restricted (no new activity; reads still work)
//    └──cancel──▶ CANCELLED at the end of the trial / current period

export const TRIAL_DAYS = 14;
export const DUE_DAYS = 7;   // invoice due this long after the period starts
export const GRACE_DAYS = 7; // after the due date, before new activity is blocked
const DAY = 86_400_000;
const MAX_PERIODS_PER_RUN = 24; // safety net if a subscription was untouched for years

/** Same day next month, clamped (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}

export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

export interface CycleInput {
  status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED';
  trialEndsAt: Date;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  hasPendingPlan: boolean;
}

export interface BillablePeriod {
  start: Date;
  end: Date;
  /** The pending plan takes effect at this period's start (only ever the first rolled period). */
  switchesPlan: boolean;
}

export interface CycleResult {
  periods: BillablePeriod[];
  cancelled: boolean;
  cancelledAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  started: boolean; // left the trial
}

/** Rolls the subscription forward to `now`: which periods begin, and whether it ends. */
export function advanceCycle(s: CycleInput, now: Date): CycleResult {
  const r: CycleResult = {
    periods: [], cancelled: false, cancelledAt: null,
    currentPeriodStart: s.currentPeriodStart, currentPeriodEnd: s.currentPeriodEnd, started: false,
  };
  if (s.status === 'CANCELLED') return r;

  let boundary: Date | null;
  if (s.status === 'TRIALING') {
    if (now < s.trialEndsAt) return r;
    boundary = s.trialEndsAt;
  } else {
    boundary = s.currentPeriodEnd && now >= s.currentPeriodEnd ? s.currentPeriodEnd : null;
  }

  let pending = s.hasPendingPlan;
  while (boundary && r.periods.length < MAX_PERIODS_PER_RUN) {
    if (s.cancelAtPeriodEnd) {
      r.cancelled = true;
      r.cancelledAt = boundary;
      return r;
    }
    const end = addMonths(boundary, 1);
    r.periods.push({ start: boundary, end, switchesPlan: pending });
    pending = false;
    if (s.status === 'TRIALING') r.started = true;
    r.currentPeriodStart = boundary;
    r.currentPeriodEnd = end;
    boundary = now >= end ? end : null;
  }
  return r;
}

/** Status from the cycle plus which platform invoices are still unpaid. */
export function paymentState(
  base: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED',
  openInvoiceDueDates: Date[],
  now: Date,
): { status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED'; restricted: boolean; restrictedSince: Date | null } {
  if (base === 'CANCELLED') return { status: 'CANCELLED', restricted: true, restrictedSince: null };
  const overdue = openInvoiceDueDates.filter((d) => d < now).sort((a, b) => a.getTime() - b.getTime());
  if (base === 'TRIALING') return { status: 'TRIALING', restricted: false, restrictedSince: null };
  if (!overdue.length) return { status: 'ACTIVE', restricted: false, restrictedSince: null };
  const since = addDays(overdue[0], GRACE_DAYS);
  return { status: 'PAST_DUE', restricted: now >= since, restrictedSince: since };
}

/** Calendar month containing `now`, in East Africa Time, as UTC instants. */
export function eatMonth(now: Date): { start: Date; end: Date } {
  const eat = new Date(now.getTime() + 3 * 3_600_000);
  const start = new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth(), 1) - 3 * 3_600_000);
  const end = new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth() + 1, 1) - 3 * 3_600_000);
  return { start, end };
}
