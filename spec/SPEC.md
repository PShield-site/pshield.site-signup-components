# Privacy Shield sign-up API — specification (v1)

One HTTP service is the single source of truth for sign-up age rules and
guardian consent. The `<privacy-shield-signup>` web component, and any thin
client generated for mobile or a backend in another language, only speak the
HTTP contract below. Rules live in `rules/age-rules.v1.json` on the server;
clients never evaluate age themselves.

- Service version: `1.1.0` (`GET /healthz`)
- API prefix: `/v1`
- Rules version: `rules.version` in `rules/age-rules.v1.json` (currently `2026.12.25.1`), returned in every age decision
- Transport: HTTPS JSON, `Content-Type: application/json`, responses `Cache-Control: no-store`

## 1. Conventions

- All request bodies are JSON objects, max 16 KB (413 `body_too_large` otherwise).
- Personal data (email, phone, name, birth, code) is sent only in POST JSON bodies. Never in URLs, query strings or server logs. The service logs only method, path, status and duration.
- Identifiers: `ch_…` challenge (one-time code), `cs_…` consent, `dl_…` delivery.
- Codes are 6 digits, valid 10 minutes, max 5 wrong attempts, 30-second resend cooldown, max 5 sends per challenge. Only an HMAC of the code is stored.
- Timestamps are ISO-8601 UTC strings. Dates used for age are UTC.

## 2. Rate limit — 5 calls per IP per minute

Every `/v1/*` request counts against a sliding-window limit keyed by client IP.
Default: **5 calls per IP per 60 seconds** (configurable with `PS_RATE_LIMIT` / `PS_RATE_WINDOW_MS`).

- Applies to browser endpoints and host API-key endpoints alike; failed requests count too.
- Does not apply to `OPTIONS` preflight or `GET /healthz`.
- Allowed responses carry `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (seconds).
- Refused responses: HTTP `429`, header `Retry-After` (seconds) and body:

```json
{ "error": "rate_limited", "message": "Too many requests. Wait and try again.", "retryAfterSeconds": 42 }
```

A normal adult sign-up costs 2 calls (`start` → `verify`). A child sign-up
costs 4 (`start`, `verify`, `guardian/challenge`, `guardian/decision`). Clients
must show `retryAfterSeconds` and wait; the bundled component polls status no
faster than once per 60 s and backs off on 429.

## 3. Authentication and origins

**Every `/v1/*` request requires an API key** — the sign-up calls a browser or
mobile client makes as well as the host's consent reads. Only `GET /healthz`
and `OPTIONS` preflight are open. Keys are issued in the Privacy Shield
customer admin console after sign-up: a **dev key** (`ps_dev_…`) for sandbox /
testing and a **live key** (`ps_live_…`) for production. One key belongs to
exactly one app, so each app needs its own key (the service refuses to start
if two apps share a key hash).

| Surface | Endpoints | Credential |
| --- | --- | --- |
| Sign-up client (browser / mobile) | `/v1/signup/*`, `/v1/consent/withdraw` | `Authorization: Bearer <apiKey>` (or `X-Api-Key: <apiKey>`), **and** the `appId` in the body must be the app that key belongs to. A browser `Origin`, when sent, must be in the app's `allowedOrigins`. |
| Host (server-to-server) | `/v1/consents…` | `Authorization: Bearer <apiKey>` or `X-Api-Key: <apiKey>`. Either an app key in `apps.json` (only its SHA-256 is stored) or a key generated in the customer admin console. |

- Missing or invalid API key on any `/v1` endpoint → `401 {"error":"unauthorized"}`.
- The key belongs to a different app than `body.appId` → `403 {"error":"app_mismatch"}`. `body.appId` is still required (missing → `400 validation_error`; unknown → `404 unknown_app`).
- A request with `Origin` not in the app's allow-list → `403 origin_not_allowed`. Requests without `Origin` (server-side, mobile) are accepted when the key is valid.
- CORS headers are returned only to allowed origins; `Access-Control-Allow-Headers` permits `content-type, authorization, x-api-key`.
- Keys are per application on both surfaces: app A's key gets `404 not_found` for app B's consents and `403 app_mismatch` on app B's sign-up endpoints.
- The key in a browser page is visible to whoever loads the page. The allow-list still blocks other sites' browsers, but anyone holding a copied key can call the API from a script. Use a dev key in sandboxes and a live key in production, and keep host-only keys (consent reads) on your server.

### Console keys

When the service is configured with a console (`"console": { "url", "appId", "cacheSeconds" }`
in `apps.json`, or `PS_CONSOLE_URL` / `PS_CONSOLE_APP` / `PS_CONSOLE_CACHE_SECONDS`), a
key that does not match any `apiKeySha256` in `apps.json` is verified against the console:

1. The key must look like a console key (`ps_dev_…` or `ps_live_…`); anything else is
   `401 unauthorized` without calling the console. `apps.json` keys are checked first and
   never call the console.
2. The service calls `POST {console.url}/api/api-keys/verify` with the key as
   `Authorization: Bearer`. The console answers `200 {"valid": true, …}` for a live key and
   `401` for an unknown or revoked one. A valid key is accepted as the app named by
   `console.appId` (may be omitted when exactly one app is configured) on both the
   sign-up and host endpoints, and sees only that app's consents.
3. The outcome (accepted or refused) is cached per key hash for `cacheSeconds` (default
   `30`, `0` disables caching). Inside the window calls make no console request, and a
   key revoked at the console stops working once the window ends.
4. If the console is unreachable, times out (`timeoutMs`, default 3000) or answers anything
   other than `200`/`401`, the call fails closed with
   `503 {"error":"console_unavailable"}` and `Retry-After: 2`. Failures are not cached.

The console holds the key hash; the service never stores console keys. Revocation takes
effect within `cacheSeconds`.

## 4. Age decision

The server computes the decision during `POST /v1/signup/verify`; a client's own
age calculation is never trusted.

**Rules table** (`rules/age-rules.v1.json`, schema `pshield.age-rules.v1`): 26 country/region rules covering 55 ISO alpha-2 codes, plus a conservative default of **18** for anything not listed. Each rule carries `age`, `consent` requirement, `verification` tier (`verified` | `provisional`), `basis`, and `source` (instrument, citation, URL, checksum).

**Age formula** — birth month and year only, no day:

```text
age = max(0, nowYearUTC − birthYear − (birthMonth >= nowMonthUTC ? 1 : 0))
```

If the birth month is the current month (or later in the year) the birthday may
still be ahead, so the person is treated as the **younger** age — the
borderline rule. A person born in December 2008 checked on 25 Dec 2026 is 17.

**Comparison** — each app has a `comparison` setting:

- `strictest` (default): `adultAge = max(ageByNationality, ageByLocation)`
- `nationality`: `adultAge = ageByNationality`
- `location`: `adultAge = ageByLocation`

`locationCountry` is resolved server-side from the trusted geo header/provider
(or the demo cookie in demo mode). Unknown location → `ageByLocation = 18`
(default), `locationCountry: null`, `locationKnown: false`. An unlisted but
well-formed country code is kept on the decision with `locationKnown: false`.

**Outcome** — `age >= adultAge ? "adult" : "child"`.

Decision object (present in `verify`, `status`, guardian `decision` and host reads):

| Field | Meaning |
| --- | --- |
| `outcome` | `adult` \| `child` |
| `age` | age computed by the borderline rule |
| `adultAge` | threshold applied |
| `comparison` | `strictest` \| `nationality` \| `location` |
| `ageByNationality`, `ageByLocation` | thresholds from each rule |
| `nationality`, `locationCountry`, `locationKnown` | inputs as decided |
| `ruleIds` | `{ nationality, location, decisive }` rule ids (`default-18` when unlisted) |
| `consentRequirement` | `null` for adults; `guardian` \| `parental` for children |
| `rulesVersion`, `rulesDigest` | version and SHA-256 of the rules table used |

## 5. Sign-up endpoints (browser / mobile client, API key required)

Common rules: `POST` only (`OPTIONS` for CORS); `Authorization: Bearer <apiKey>` (or `X-Api-Key`) required (`401 unauthorized` if missing or invalid); `appId` required and must be the key's app (`400 validation_error`, `404 unknown_app`, `403 app_mismatch`); malformed JSON → `400 invalid_json`. Contact values are normalised: email is trimmed and lower-cased; phone strips spaces, dashes, dots, parentheses and is prefixed with `+`.

### 5.1 `POST /v1/signup/start` — send the person a one-time code

Request:

```json
{ "appId": "spread", "policyVersion": "1", "contact": { "type": "email", "value": "you@example.com" } }
```

`contact.type` is `email` or `phone`. `policyVersion` must equal the app's
current policy version, else `409 policy_version_mismatch` (so the person is
never recorded against text they did not see).

Response `202`:

```json
{ "challengeId": "ch_…", "deliveryId": "dl_…", "channel": "email",
  "expiresAt": "2026-12-25T10:10:00.000Z", "resendAfterSeconds": 30, "appName": "Spread" }
```

### 5.2 `POST /v1/signup/resend` — send a new code for a challenge

Request: `{ "appId": "...", "challengeId": "ch_…" }`

Response `202`: same shape as `start` (without `appName`). A new code replaces
the old one (the previous code stops working). Errors: `429 resend_too_soon`
(+ `retryAfterSeconds`, `Retry-After`), `429 resend_limit` after 5 sends,
`410 challenge_expired`, `409 challenge_used`.

### 5.3 `POST /v1/signup/verify` — verify the code and decide

Request:

```json
{ "appId": "spread", "challengeId": "ch_…", "code": "123456",
  "nationality": "IN", "birth": { "month": 12, "year": 2008 } }
```

- Inputs are validated **before** the code is checked, so a bad nationality or
  birth does not burn the code (`400 validation_error`, `field`
  `nationality` | `birth` | …).
- `nationality` must be an ISO alpha-2 code from `data/countries.v1.json`.
- `birth.year` must be 1900..currentYear; `birth.month` 1..12.

Response `200`:

```json
{
  "status": "approved" | "guardian_required",
  "consentId": "cs_…",
  "subjectToken": "…",
  "decision": { "outcome": "child", "age": 17, "adultAge": 18, "...": "see §4" }
}
```

- `approved` — the person is an adult: consent is recorded, `verification = { method: "<email|phone>_otp", at }`, `expiresAt = now + retentionDays`.
- `guardian_required` — a consent record exists in `guardian_pending`; nothing is approved until a guardian approves (§5.5). `expiresAt = now + 7 days`.
- `subjectToken` is a bearer capability for this sign-up (status, guardian challenge, withdrawal). It is returned once; only its SHA-256 is stored.
- Reusing a completed challenge → `409 challenge_used`; wrong code →
  `400 invalid_code` + `attemptsRemaining`; 5th wrong → `423 challenge_locked`;
  expired → `410 challenge_expired`.

### 5.4 `POST /v1/signup/guardian/challenge` — send the guardian a code

Request: `{ "appId", "consentId", "subjectToken", "guardian": { "type": "email"|"phone", "value": "…" } }`

- Requires a `guardian_pending` consent with a valid `subjectToken`.
- The guardian's contact must differ from the child's own contact → else `400 guardian_contact_invalid`.
- Cooldown 30 s and max 5 sends per consent (`429 resend_too_soon`, `429 resend_limit`).

Response `202`:

```json
{ "challengeId": "ch_…", "deliveryId": "dl_…", "channel": "email",
  "guardianMasked": "p•••••@•••.com", "expiresAt": "…" }
```

The guardian's message includes the child's nationality, the policy text id,
version and SHA-256 so the guardian knows what they approve.

### 5.5 `POST /v1/signup/guardian/decision` — approve or decline

Request:

```json
{ "appId", "consentId", "challengeId", "approve": true, "code": "654321" }
```

- `approve: true` requires the guardian's valid code (same attempt/expiry rules as §5.3).

  Response `200`: `{ "status": "approved", "consentId", "decision", "verification": { "method": "guardian_email_otp" | "guardian_phone_otp", "at" }, "expiresAt" }` — `expiresAt = now + retentionDays`.
- `approve: false` needs no code. Response `200`: `{ "status": "refused", "consentId", "reason": "guardian_declined" }` — `expiresAt = now + 30 days`.
- Not pending / expired / wrong challenge → `409 conflict`, `410 consent_expired`, `404 challenge_not_found`.

### 5.6 `POST /v1/signup/status` — check where a sign-up stands

Request: `{ "appId", "consentId", "subjectToken" }`

Response `200`:

```json
{ "status": "guardian_pending", "consentId": "cs_…", "decidedAt": null, "decision": { "…": "…" } }
```

Possible `status`: `guardian_pending`, `approved`, `refused` (adds `"reason": "guardian_declined"`), `withdrawn`. Wrong token → `401 unauthorized`; unknown or expired → `404 not_found`.

### 5.7 `POST /v1/consent/withdraw` — the person withdraws

Request: `{ "appId", "consentId", "subjectToken" }`

Response `200`: `{ "status": "withdrawn", "consentId", "withdrawnAt" }`. Idempotent. A refused consent → `409 conflict`. After withdrawal `expiresAt = now + 30 days`.

## 6. Host endpoints (API key)

| Method & path | Result |
| --- | --- |
| `GET /v1/consents` | `{ "consents": [ … ] }` for this app, newest first (summary rows: id, status, policyVersion, subject, nationality, locationCountry, birth, guardian, createdAt, decidedAt, withdrawnAt, expiresAt) |
| `GET /v1/consents/:id` | `{ "consent": { … } }` full consent record (§7), current status |
| `POST /v1/consents/:id/withdraw` | `{ "status": "withdrawn", "id", "withdrawnAt" }` (409 if refused; idempotent) |
| `DELETE /v1/consents/:id` | `{ "deleted": true, "id" }` — erasure |
| `POST /v1/consents/:id/delete` | same as DELETE |

**The host must gate account creation/access on `GET /v1/consents/:id` returning
`consent.status === "approved"`** — call it from the host's own server with the
API key, never trust the browser event alone.

## 7. Consent record

```json
{
  "id": "cs_…", "appId": "spread", "status": "approved",
  "policy": { "version": "1", "textId": "spread-policy-v1", "sha256": "…", "text": "…" },
  "subject": { "contactType": "email", "contact": "you@example.com", "verifiedAt": "…" },
  "nationality": "IN", "locationCountry": "IN", "locationSource": "header:cf-ipcountry", "locationKnown": true,
  "birth": { "month": 12, "year": 2008 },
  "decision": { "…": "§4 decision object" },
  "guardian": { "contactType": "email", "contact": "parent@example.com", "challengedAt": "…", "lastSentAt": "…", "sends": 1, "verifiedAt": "…", "declinedAt": null },
  "verification": { "method": "guardian_email_otp", "at": "…" },
  "createdAt": "…", "updatedAt": "…", "decidedAt": "…", "withdrawnAt": null, "expiresAt": "…",
  "history": [ { "at": "…", "event": "subject.verified", "detail": { "contactType": "email", "method": "email_otp" } }, "…" ]
}
```

This records who, what text and version (plus its hash), when, and how
verified. `history` events: `subject.verified`, `consent.approved`,
`guardian.required`, `guardian.challenged`, `guardian.approved`,
`guardian.declined`, `consent.refused`, `consent.withdrawn` (detail `by:
subject|host`). `subjectTokenHash` is never returned.

## 8. Lifecycle and retention

```text
            verify(adult)                 guardian approve
  start ──────────────────► approved ◄────────────────── guardian_pending
                              │                                │
                              │ withdraw (person or host)      │ guardian declines
                              ▼                                ▼
                           withdrawn                         refused
```

- `guardian_pending` expires after 7 days → `404` on status/host reads; the record is deleted.
- `approved` expires after the app's `retentionDays` (default 365) → the record is deleted by the sweep.
- `withdrawn` and `refused` records are kept 30 days, then deleted.
- `DELETE /v1/consents/:id` erases immediately.
- A status read past expiry also reports nothing (the sweep runs on every request).

## 9. Errors and headers

Error body: `{ "error": "<code>", "message": "<english text>", ...extra }`.
`Retry-After` accompanies every 429. Allowed browser responses include CORS
headers for allowed origins, including on error responses.

| HTTP | `error` | When |
| --- | --- | --- |
| 400 | `validation_error`, `invalid_code`, `invalid_json`, `invalid_request`, `guardian_contact_invalid` | bad input; `field` names the field; `attemptsRemaining` on invalid code |
| 401 | `unauthorized` | missing or invalid API key (every `/v1` endpoint), or wrong subject token |
| 403 | `origin_not_allowed`, `app_mismatch` | browser origin not in the app's allow-list; API key belongs to a different app than `body.appId` |
| 404 | `unknown_app`, `challenge_not_found`, `not_found` | |
| 405 | `method_not_allowed` | |
| 409 | `policy_version_mismatch`, `challenge_used`, `conflict` | |
| 410 | `challenge_expired`, `consent_expired` | |
| 413 | `body_too_large` | body over 16 KB |
| 423 | `challenge_locked` | 5 wrong codes |
| 429 | `rate_limited`, `resend_too_soon`, `resend_limit` | see §2, §5.2 |
| 500 | `internal_error` | |
| 503 | `console_unavailable` | console key verification unreachable or failing; `Retry-After` present (§3 Console keys) |

`GET /healthz` (not rate limited): `{ "ok": true, "service": "pshield-signup", "version", "rulesVersion", "rateLimit": { "limit", "windowMs" } }`.

## 10. Conformance suite — proving a thin client behaves the same

The JSON files in `spec/conformance/` are language-neutral:

- `age-cases.json` — 21 pure age-decision cases (borderline month, year rollover, comparison modes, unknown/unlisted location, per-country ages). Evaluate with §4 and compare every key in `expect`.
- `flows.json` — 9 multi-step HTTP exchanges (adult, borderline child, child + guardian approve, guardian refusal, code retry/cooldown/replay, location comparison, validation/origin errors, withdrawal/deletion/host auth, API-key enforcement on every sign-up endpoint). Every step sends its API key. Step placeholders: `$<stepId>.<path>` (value from an earlier response), `$mailbox:<stepId>` and `$mailbox:<stepId>#wrong` (the delivered OTP / a different 6-digit code, fetched from the conformance mailbox hook), `$env.apiKey`, `$env.apiKeyLocation`.

Reference runner (Node, no dependencies):

```bash
node spec/conformance/run.mjs                  # 30 checks against an in-process service with a pinned clock
node server/server.mjs --conformance           # or serve the conformance apps on HTTP:
node spec/conformance/run.mjs --url http://127.0.0.1:8787 \
  --api-key ps_conformance_local_only_not_a_real_key_5e2d7c1a \
  --api-key-location ps_conformance_location_local_only_not_a_real_7d3b
```

In `--url` mode the clock-dependent resend-cooldown case is skipped (30 → 29
checks); set `PS_FAKE_NOW=2026-12-25T10:00:00Z` on the server to pin the date
the flow expectations assume. Conformance mode adds the two conformance apps
(each with its own key) and `/__conformance/mailbox`, lifts the rate limit unless `PS_RATE_LIMIT` is
set, and must never be enabled in production.

To verify a generated thin client in another language: implement the §1–§9
contract, run `flows.json` through your client's transport (or run the runner
against your server with `--url`), and assert the same `expect` blocks. The
rate-limit behaviour is covered by `test/ratelimit.test.mjs` (5 allowed, 6th is
429 with `Retry-After`, window slides after 60 s, preflight/healthz exempt,
browser and host calls share the allowance).

## 11. Web component contract (for host apps)

`<privacy-shield-signup service api-key app-id policy-version language>` calls only
§5.1–§5.7, sending `api-key` as `Authorization: Bearer`. Events (all `bubbles: true, composed: true`):

| Event | `detail` | When |
| --- | --- | --- |
| `ps-approved` | `{ status: "approved", consentId, decision, verification? }` (`verification` added when a guardian approves) | adult verified, or guardian approved |
| `ps-guardian-pending` | `{ consentId, guardianMasked, decision }` | guardian code sent |
| `ps-refused` | `{ reason: "guardian_declined" \| "withdrawn", consentId }` | declined or withdrawn |
| `ps-error` | `{ code, message, status, field?, retryAfterSeconds?, attemptsRemaining? }` | any failed call |

Hosts must still confirm with `GET /v1/consents/:id` (§6) on their own server.
