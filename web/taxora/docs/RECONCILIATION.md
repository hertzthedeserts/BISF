# Payment reconciliation (Phase 4)

Money customers pay into M-Pesa or the bank is brought in from statement
files and matched to issued invoices and debit notes. Every document shows
what has been paid, what was credited and what is still owed.

## What exists

| Thing | Endpoint | Permission |
|---|---|---|
| Payment accounts | `GET/POST /payments/accounts` | `payments:read` / `payments:reconcile` |
| Import a statement (multipart, field `file`) | `POST /payments/accounts/:id/imports` | `payments:reconcile` |
| Recent imports | `GET /payments/imports` | `payments:read` |
| Statement lines + suggestions | `GET /payments/lines?status=&accountId=` | `payments:read` |
| Allocate (part of) a line | `POST /payments/lines/:id/allocations` `{invoiceId, amount}` | `payments:reconcile` |
| Remove an allocation | `DELETE /payments/allocations/:id` | `payments:reconcile` |
| Not a customer payment / undo | `POST /payments/lines/:id/ignore` `{reason}`, `.../unignore` | `payments:reconcile` |
| Documents with money owing | `GET /payments/open-documents` | `payments:read` |
| Dashboard numbers | `GET /payments/summary` | `payments:read` |

`GET /invoices` and `GET /invoices/:id` now include `amountPaid`,
`creditedAmount`, `balance` and `paymentStatus` (`UNPAID`,
`PARTIALLY_PAID`, `PAID`, `CREDITED`; null for drafts and credit notes).
The detail endpoint also lists `payments`.

Web: **Payments** page (summary, accounts, upload, matching worklist), and
paid/balance on the invoice list and detail pages.

Code: `apps/api/src/reconciliation/`. Sample file: `docs/samples/mpesa-statement-sample.csv`.

## Statement formats

**M-Pesa** — the CSV statement from the M-Pesa business (org) portal. The
importer finds the header row under the title block and reads `Receipt No.`,
`Completion Time`, `Transaction Status`, `Paid In`, `Other Party Info`
(split into a possibly masked phone, e.g. `254712***678`, and a name) and
`A/C No.` (the account reference the customer typed). Only *Completed*,
money-in rows are imported.

**Bank** — any CSV export with a date column and either a credit (money-in)
column or a signed amount column. Column names are matched loosely
(`Credit`/`Money In`/`Deposit`, `Narration`/`Description`/`Details`,
`Reference`/`Ref No`, ...). Dates may be `2026-11-08`, `08/11/2026`
(day first, as Kenyan banks write them) or `8-Nov-2026`; times are read as
East Africa Time. Opening/closing balance rows and money out are skipped.

Files are limited to 5 MB. A file that fails to parse is rejected as a
whole, with the row number, so nothing is half-imported.

## Duplicates

- The **same file** can't be imported twice into an account (SHA-256 of the file).
- **Overlapping statements** are safe: each line has an `externalRef`
  (M-Pesa receipt number, the bank's transaction ID, or — when the bank
  gives none — a stable hash of date, amount, reference and description
  plus its position among identical lines) that is unique per account.

## Matching rules

Money is only ever applied **automatically** when the payer named the
document: the reference (or description) contains an invoice or debit
note number, typed any common way (`INV-000012`, `inv 12`, `INV000012`).
One payment naming several documents is split across them in the order
named, each up to its balance. Anything left over stays unallocated.

Everything else becomes a **suggestion** that a person confirms:

| Signal | Score |
|---|---|
| Reference names the document | 100 |
| Amount equals the balance due | 50 |
| Payer's phone matches the customer's (through Safaricom masking) | 30 |
| Payer's name shares a word with the customer's (ignoring "Ltd", "Hardware", ...) | 20 |
| Amount smaller than the balance (possible part-payment) | 5 |

A suggestion needs at least 35, so an exact amount qualifies, and a
part-payment needs the phone too. A name alone never does. Up to three are
shown, strongest first, then oldest invoice first.

Tip for tenants: ask customers to enter the **invoice number as the
M-Pesa account number**. Those payments then match with no manual work.

## Balances

`balance = total − issued credit notes against it − allocations`, computed
on read and never stored, so it can't drift. Allocations can't exceed the
line's unallocated amount or the document's balance. Both rows are locked
(`SELECT … FOR UPDATE`, statement line first, then document) inside the
transaction, so two people allocating at the same moment can't
over-allocate. A credit note issued *after* payment can make the balance
negative; the document then shows the customer **in credit**.

All allocations, removals, ignores and imports are written to the audit log.

## Not in Phase 4 (on purpose)

- **Live M-Pesa (Daraja C2B) or bank API feeds.** Imports are file-based.
  The parsers produce the same `ParsedLine` a webhook handler would, so a
  live feed can be added without changing matching. It needs a public HTTPS
  callback URL, Daraja credentials and callback signature/IP checks.
- Refunds and money out, customer credit balances carried to other
  invoices, and receipts (customer-facing payment acknowledgements).
- Multi-currency conversion (allocations require matching currencies).
- Reading PDF statements (CSV only).
