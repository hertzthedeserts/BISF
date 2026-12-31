# KRA eTIMS submission (Phase 3)

Every invoice, credit note and debit note a tenant issues is queued for
KRA's eTIMS (electronic Tax Invoice Management System). The control unit's
receipt data (CU invoice number, receipt signature, internal data, QR code)
is stored and printed on the PDF.

> **Status: built and tested against the local simulator only.** The OSCU
> client follows KRA's specification as we understand it but has not yet
> been run against the KRA sandbox. Nothing here may be described as
> KRA-certified until it passes KRA's own testing. See
> "Before going live" below.

## What exists

| Thing | Endpoint | Permission |
|---|---|---|
| Device status + available modes | `GET /etims/device` | `etims:read` |
| Configure device | `PUT /etims/device` | `etims:manage` |
| Initialize device | `POST /etims/device/initialize` | `etims:manage` |
| Submission queue | `GET /etims/submissions?status=` | `etims:read` |
| One submission (incl. exact payload + KRA response) | `GET /etims/submissions/:invoiceId` | `etims:read` |
| Retry a failed submission | `POST /etims/submissions/:invoiceId/retry` | `etims:manage` |

`GET /invoices/:id` and `POST /invoices/:id/issue` include an
`etimsSubmission` object (receipt fields only, no payloads).

Web: **KRA eTIMS** page (device setup + queue), an eTIMS card on each
issued document, and an eTIMS column in the invoice list.

Code: `apps/api/src/etims/`.

## Modes

| Mode | What it does | When |
|---|---|---|
| `SIMULATOR` | Local fake control unit. IDs start with `SIM`; PDFs are stamped *"not valid for tax purposes"*; the QR code holds no link. | Default. Development, demos, training. |
| `OSCU` | KRA's Online Sales Control Unit API at `ETIMS_OSCU_BASE_URL`. | Only once KRA has approved the tenant's device. Hidden unless the server sets `ETIMS_OSCU_BASE_URL`. |

Each submission records the mode it was sent with, so a simulated receipt
stays marked as simulated even if the tenant later switches to OSCU.

## Lifecycle

```text
issue ──▶ [same DB transaction] document ISSUED + submission PENDING
              │
              ├─ first attempt immediately (usually done before the HTTP response)
              │
              ├─ success ──────────────▶ SUBMITTED  (receipt stored, printed on PDF)
              ├─ temporary failure ────▶ PENDING    (retried with backoff 30s → 1h, max 10 tries)
              └─ permanent rejection ──▶ FAILED     (needs a fix + "Retry", e.g. after correcting data)
```

- **Issuing never fails because KRA is down.** The document is issued and
  queued; the background worker (`etims.worker.ts`) retries it.
- **The queue entry is created inside the issue transaction**, so a
  document can't be issued without being queued.
- **Retries reuse the same eTIMS invoice number** (`traderInvoiceNo`,
  allocated once per control unit), so a retry can't create a second sale at KRA.
- **Credit notes wait for their invoice.** A credit note is sent as a refund
  (`rcptTyCd = R`) referencing the original's eTIMS number, so it waits
  (without counting as a failed attempt) until KRA has accepted the invoice.
  A credit note against an invoice issued *before* eTIMS was set up fails:
  KRA has nothing to credit against.
- **Debit notes** are sent as normal sales (`rcptTyCd = S`) with the
  original invoice number in the remark. *Confirm this with KRA.*
- **Documents issued with no active device** stay `NOT_SUBMITTED`. They are
  not back-filled automatically when a device is set up later.
- The device can't be changed while documents are still `PENDING`.
  Changing its identity (mode, PIN, branch, serial) requires initializing again.
- Several workers or API instances are safe: each submission is claimed with
  a guarded update and a 2-minute lock that expires on its own.

## Tax type mapping

| Our category | KRA tax type | Rate sent |
|---|---|---|
| `STANDARD` | B | from the line (16%) |
| `ZERO_RATED` | C | 0% |
| `EXEMPT` | A | 0% |

Bands D (non-VAT) and E (8%) are not issued yet. The mapping lives in
`etims-payload.ts` (`TAX_TYPE_FOR_CATEGORY`) and is unit tested.

## Configuration

| Variable | Purpose |
|---|---|
| `ETIMS_ENCRYPTION_KEY` | 32 random bytes, base64. Encrypts the OSCU communication key (`cmcKey`) at rest (AES-256-GCM). Required for OSCU. |
| `ETIMS_OSCU_BASE_URL` | KRA OSCU base URL (sandbox or production). Unset = OSCU mode unavailable. |
| `ETIMS_QR_BASE_URL` | Receipt-verification link encoded in the QR code. Defaults to KRA's sandbox link. |
| `ETIMS_HTTP_TIMEOUT_MS` | Per-call timeout to KRA (default 15000). |
| `ETIMS_WORKER_ENABLED` | `false` turns off the retry worker (tests). |
| `ETIMS_WORKER_INTERVAL_MS` | How often the worker looks for due submissions (default 30000). |

## Before going live (must do)

1. **Get KRA OSCU sandbox access** for a test PIN and device, set
   `ETIMS_OSCU_BASE_URL` to the sandbox, and run initialize + a few sales.
2. **Verify against the spec version KRA gives you**: endpoint paths
   (`PATHS` in `adapters/oscu.adapter.ts`), headers, response fields, the
   QR link format, refund reason codes (`rfdRsnCd` is sent as null today),
   whether unit prices should be VAT-inclusive, and how debit notes should be sent.
3. **Item registration.** KRA expects item codes and classification codes
   (`itemCd`, `itemClsCd`). We send null today. Products need KRA item
   classification and an item-registration call before OSCU go-live.
4. **Review the tax mapping and rates** with a Kenyan tax professional.
5. Complete KRA's integrator certification process.

## Not in Phase 3 (on purpose)

- Item registration / classification codes, stock movements, purchases
  (KRA OSCU also covers these).
- Multiple branches or devices per tenant (one device per tenant today).
- Back-filling documents issued before eTIMS was set up.
- Cancelling a submitted sale (correct it with a credit note instead).
- Alerts when submissions fail (visible in the queue only).
- Idempotency keys on create endpoints (still open from Phase 2).
