# Enterprise identity & integrations (Phase 7)

API keys for integrations, SCIM 2.0 user provisioning, and OpenID Connect
single sign-on. Configured per business under **Integrations**.

## API keys

- `POST /api-keys` `{ name, kind: "API", permissions: [...], expiresInDays? }` → the
  full key (`ka_live_…`) is returned **once**; only its SHA-256 is stored.
- Use as `Authorization: Bearer ka_live_…` on the normal API. A key acts as
  the person who created it (for audit and "created by" fields), limited to
  the permissions chosen — which must be ones the creator holds. Keys can't
  manage keys, SSO or billing, and keys can't create keys.
- Revoke with `DELETE /api-keys/:id` — effective on the next request. If the
  creator is deactivated, their keys stop working too (the tenant guard
  checks the user on every request). Rotation = create a new key, switch
  over, revoke the old one.

## SCIM 2.0 (user provisioning)

- Create a **SCIM token** (`kind: "SCIM"`, needs `users:manage`) and give the
  identity provider:
  - Base URL: `https://<api host>/api/v1/scim/v2`
  - Auth: Bearer token `ka_scim_…`
- Supported: `GET/POST /Users`, `GET/PUT/PATCH/DELETE /Users/:id`, filters
  `userName eq "…"` and `externalId eq "…"`, pagination (`startIndex`, `count`),
  `ServiceProviderConfig`. Okta and Microsoft Entra ID PatchOp variants
  (capitalised ops, `"False"` strings, value objects) are handled.
- New users get the **STAFF** role (created on demand) and a random password
  nobody knows — they sign in with SSO. Plan user limits apply (402).
- **Deactivating** (PATCH `active: false` or DELETE) ends sessions and refuses
  the person's existing access token on the next request. DELETE deactivates
  rather than erasing, so records keep their author. The **last active owner
  cannot be deactivated** through SCIM, so provisioning can't lock a business out.
- Not yet: Groups (role mapping from IdP groups), bulk operations, ETags.

## Single sign-on (OpenID Connect)

1. In the identity provider, register a web app with redirect URI
   `https://<api host>/api/v1/auth/sso/callback` (shown on the Integrations page;
   set `API_PUBLIC_URL`).
2. Under Integrations, enter the issuer URL, client ID and client secret. The
   issuer is contacted (discovery) before saving. The secret is encrypted
   (AES-256-GCM, `ETIMS_ENCRYPTION_KEY`) and never returned.
3. People choose **Sign in with SSO** on the login page with their business slug.

Options: allowed email domains; create accounts on first sign-in (with a
default role, subject to plan seats); **require SSO** — password sign-in is
then refused for everyone except owners, who keep it as a break-glass route.

Security checks on every sign-in: authorization code flow with **PKCE (S256)**,
single-use `state` (10-minute expiry, deleted on use), `nonce` bound to the ID
token, ID token signature verified against the provider's JWKS, `iss`/`aud`/
`exp` checked, `email_verified` honoured. Tokens are handed to the web app in
the URL **fragment** and removed from the address bar immediately.

**SSRF protection:** every URL the server fetches (discovery, token, JWKS)
must be `https` and resolve only to public addresses — private, loopback,
link-local (cloud metadata) and CGNAT ranges are refused, redirects are not
followed, responses are capped at 1 MB with a 10 s timeout. `http://localhost`
is allowed only outside production (set `SSO_ALLOW_LOCALHOST=false` to
forbid it everywhere). Residual risk: DNS rebinding between the check and the
fetch; put the API behind an egress proxy in production.

Tested end to end against a local fake identity provider
(`test/enterprise.e2e-spec.ts`); not yet tried against a real Okta/Entra tenant.

## Not in Phase 7

- SAML 2.0 (OIDC only), IdP-initiated sign-in, single logout.
- SCIM Groups / role mapping; just-in-time role updates from SSO claims.
- Refresh-token endpoint (sessions still last 15 minutes in the web app).
