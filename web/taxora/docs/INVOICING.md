# Invoice engine (Phase 2)

## What exists

| Thing | Endpoint(s) | Permission |
|---|---|---|
| Customers | `POST/GET /customers`, `GET /customers/:id` | `customers:manage` |
| Products | `POST/GET /products`, `GET /products/:id` | `products:manage` |
| Invoices | `POST /invoices` (draft), `GET /invoices`, `GET /invoices/:id` | `invoices:create` / `invoices:read` |
| Issue | `POST /invoices/:id/issue` | `invoices:issue` |
| Credit / debit notes | `POST /invoices/:id/credit-notes`, `.../debit-notes` | `invoices:create` |
| PDF | `GET /invoices/:id/pdf` | `invoices:read` |

Full request/response shapes: `/api/docs` (Swagger) once the API is running.

## Lifecycle

```text
DRAFT  ──issue──▶  ISSUED   (immutable from here on)
                      │
                      ├─▶ CREDIT_NOTE (draft → issued)   reduces what the customer owes
                      └─▶ DEBIT_NOTE  (draft → issued)   increases it
```

- A **draft** gets no number. The number (`INV-000001`, `CN-000001`,
  `DN-000001`) is assigned atomically at issue time from a per-tenant,
  per-type counter (`document_sequences`), so two concurrent issues can
  never receive the same number.
- **Issued documents are never edited.** There is deliberately no update
  or delete endpoint. Mistakes are corrected with a credit note (and a
  fresh invoice if needed) — this is what an auditor expects.
- Credit notes can only be raised against an *issued invoice*, and the sum
  of all credit notes may not exceed the invoice total.
- Invoices, credit notes and debit notes share one table (`invoices`) with
  a `type` column; notes reference the invoice they adjust via
  `originalInvoiceId`.

## How VAT is calculated

Code: `apps/api/src/invoices/tax-engine.ts` (pure functions, fully unit tested).

1. `line gross = quantity × unitPrice` (unit prices are **VAT-exclusive**)
2. `net = line gross − discount` (discount is an **absolute amount** per line)
3. `VAT = net × rate ÷ 100`, rounded **half-up to 2 decimal places per line**
4. Document totals are the **sum of the rounded lines**, so the printed
   lines always add up to the printed totals.

All arithmetic uses `decimal.js`; money is `Decimal(18,2)` in Postgres and
`string` in the API. Never floats.

Each stored line records `taxRuleId`, the `taxRate` snapshot, and an
`explanation` string showing the working, so any figure can be traced to
the exact rule version that produced it.

### Rates are data, not code

`tax_rules` is a versioned table (`category`, `rate`, `effectiveFrom`,
`effectiveUntil`). The engine picks the active rule whose date range
contains the **invoice date**. When the law changes: set `effectiveUntil`
on the old row and **add** a new row. Never edit a rate in place — old
invoices must stay explainable.

> **Action required before real use:** `prisma/seed.ts` seeds STANDARD 16%,
> ZERO_RATED 0%, EXEMPT 0%. These are starting values for development.
> Confirm them (and which goods/services fall in which category) against
> current KRA guidance and the latest Finance Act, ideally with a Kenyan
> tax professional.

## Not in Phase 2 (on purpose)

- **eTIMS** arrived in Phase 3; see `docs/ETIMS.md`. This product must
  not be described as KRA-compliant or certified until that integration
  has passed KRA's own testing.
- Idempotency keys on create endpoints (so a retried request can't create
  two drafts). Still open after Phase 3.
- Editing drafts, input VAT / purchases, receipts and refunds, multi-currency
  conversion (a `currency` field exists; amounts are not converted).
