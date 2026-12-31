# Billing & subscriptions (Phase 6)

How the **platform** charges each tenant for using Kenyan Avalara. (Not to be
confused with the tenants' own invoicing to their customers, Phase 2.)

> **Before charging anyone:** the seeded plan prices (Starter KES 1,500,
> Growth 4,500, Business 12,000 a month, VAT-exclusive) and limits are
> placeholders. Change them in the `plans` table (re-seeding never
> overwrites existing plans). Confirm the platform's own VAT position
> (`BILLING_VAT_RATE`, default 16) with your accountant.

## Lifecycle

```text
signup ─▶ TRIALING (14 days, Growth limits)
            │ trial ends
            ▼
          ACTIVE ──period ends──▶ next monthly period + platform invoice (KA-000123)
            │  ▲
 invoice    │  │ paid
 past due   ▼  │
          PAST_DUE ──7 more days──▶ restricted: no new activity, data still readable
cancel ─▶ ends at the trial/period end ─▶ CANCELLED (choose a plan to come back)
```

- Each monthly period gets **one** platform invoice (plan price + VAT, due 7
  days after the period starts). A unique `(subscription, periodStart)` and a
  row lock make double-billing impossible even if two processes race.
- **Restricted** means: issuing documents, adding payment accounts and adding
  locations return **402 Payment Required** with a plain explanation. Reading
  data, downloading PDFs and paying are never blocked.
- **Plan changes**: immediate during the trial or when coming back after
  cancellation; otherwise the new plan starts at the next period and is billed
  then. No proration (deliberately simple; revisit if customers ask).
- **Limits** (`null` = unlimited): documents issued per calendar month
  (Nairobi time), active payment accounts, active locations. Users are shown
  but not enforced yet (there is no add-user flow). Limits are checked before
  the action; two simultaneous requests at the very limit can both pass
  (soft limit, by design).
- Status is re-derived on every billing read and entitlement check, and an
  hourly worker (`BILLING_WORKER_INTERVAL_MS`) keeps idle tenants current.
- Tenants created before Phase 6 get a fresh 14-day trial the first time billing is touched.

## Endpoints

| | Endpoint | Permission |
|---|---|---|
| Plans | `GET /billing/plans` | `billing:read` |
| Subscription, usage, amount due | `GET /billing` | `billing:read` |
| Change plan | `POST /billing/subscription/plan` `{planCode}` | `billing:manage` |
| Cancel / undo cancel | `POST /billing/subscription/cancel`, `.../resume` | `billing:manage` |
| Platform invoices | `GET /billing/invoices` | `billing:read` |
| Simulated payment (dev only) | `POST /billing/invoices/:id/simulate-payment` | `billing:manage` |

`billing:manage` is OWNER-only by default; ADMIN can read.

Web: **Billing** page (plan, usage meters, plans, invoices, cancel) and a
banner on every page when the trial is ending, payment is overdue, or the
account is restricted.

## Getting paid

There is no live payment collection yet. `BILLING_SIMULATED_PAYMENTS=true`
(development only) adds a "Pay (simulated)" button. In production, tenants
pay by M-Pesa/bank quoting the KA- number and a platform admin records the
payment (Phase 7: `POST /admin/billing-invoices/:id/mark-paid`).

## Not in Phase 6

- Live collection (M-Pesa STK push via Daraja, card payments), receipts and PDF platform invoices.
- Proration, discounts/coupons, annual plans, credit notes on platform invoices.
- Email reminders before the trial ends or when payment is overdue (in-app banner only).
