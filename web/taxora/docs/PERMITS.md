# County permits (Phase 5)

A compliance tracker for the licences a Kenyan business needs at each place
it operates: county Single Business Permit, fire safety, public health,
food hygiene, signage/advertising, liquor and others. It shows what is valid,
what is expiring, what has lapsed, what was paid, and keeps a scan of each permit.

> Nothing is filed with or paid to a county automatically. County systems
> (e.g. county e-permit portals) have no common API. No county fees are
> pre-loaded: they differ by county and change with each county's Finance
> Act, so tenants record what they actually paid.

## What exists

| Thing | Endpoint | Permission |
|---|---|---|
| The 47 counties | `GET /permits/counties` | `permits:read` |
| Locations | `GET/POST /permits/locations`, `PATCH /permits/locations/:id` | `permits:read` / `permits:manage` |
| Permits (filter `?status=`, `?locationId=`) | `GET/POST /permits`, `GET/PATCH /permits/:id` | `permits:read` / `permits:manage` |
| Record a renewal | `POST /permits/:id/renew` | `permits:manage` |
| Scans | `POST /permits/:id/documents` (multipart `file`), `GET`/`DELETE /permits/:id/documents/:docId` | `permits:manage` / `permits:read` |
| Dashboard numbers | `GET /permits/summary` | `permits:read` |

Web: **Permits** page — counts, a "needs action" list, locations, permits
with expandable detail (files, renewal).

Code: `apps/api/src/permits/` (rules in `permits-domain.ts`, unit tested).

## Status (derived, never stored)

| Status | Meaning |
|---|---|
| `PENDING` (shown "Applied") | No expiry date yet: applied for, not issued |
| `ACTIVE` ("Valid") | Valid and not inside its warning window |
| `EXPIRING` | Within `renewalLeadDays` (default 30) of expiry |
| `EXPIRED` | Past its expiry date (a permit is valid through its whole expiry day) |
| `RENEWED` | A newer permit replaces it, whatever its dates |

Renewal creates a new permit linked to the old one (`replacesPermitId`, unique,
so a permit can only be renewed once — concurrent renewals get 409). Counties
are validated against the 47 in the Constitution's First Schedule and
normalised ("nairobi city" → "Nairobi").

## Scans

PDF, PNG or JPEG, up to 5 MB, 10 per permit. The type is detected from the
file's content (magic bytes), never from its name or the browser's claim, so
an HTML or executable file renamed `.pdf` is refused. Downloads are sent as
attachments with the detected type, `X-Content-Type-Options: nosniff` and a
locked-down Content-Security-Policy. File names are stripped of paths and
unsafe characters. Files are stored in Postgres (`bytea`) for now — move to
object storage if volumes grow.

## Not in Phase 5 (on purpose)

- Email/SMS reminders (expiry warnings show in the app only; needs a mail/SMS provider).
- Filing or paying through county portals; county fee schedules.
- Deleting permits (edit them, or record a renewal; history is kept).
- Virus scanning of uploads (type-checked only).
