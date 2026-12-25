# Integrating `<privacy-shield-signup>` into a host app

This guide is for the host application (first host: Spread). The component is
one file; all rules, codes and records stay on the Privacy Shield service.

## 1. Add the component

```html
<script type="module" src="https://<published address>/privacy-shield-signup.js"></script>

<privacy-shield-signup
  service="https://<api address>"
  api-key="ps_dev_…"
  app-id="spread"
  policy-version="1"
  language="en">
  <span slot="policy">By continuing you agree to the <strong>Spread Privacy Notice (version 1)</strong>.</span>
</privacy-shield-signup>
```

| Attribute | Meaning |
| --- | --- |
| `service` | base URL of the Privacy Shield sign-up service (no trailing slash needed) |
| `api-key` | the app's API key from the Privacy Shield customer admin console: `ps_dev_…` for sandbox/testing, `ps_live_…` for production. Sent as `Authorization: Bearer` on every call |
| `app-id` | the application id issued by the console (or `node server/admin.mjs create-app`); must be the app the key belongs to |
| `policy-version` | current policy version for this app; must match the server or the first call returns `policy_version_mismatch` |
| `language` (or `lang`) | BCP-47 tag used for month names and `Intl` formatting; default `en` |

**Every `/v1` endpoint requires an API key** — the component's sign-up calls
(`start`, `resend`, `verify`, guardian `challenge`/`decision`, `status`,
`consent/withdraw`) as well as the host's consent calls. Missing or invalid
key → `401 unauthorized`; a key for a different app than `app-id` →
`403 app_mismatch`. Only `GET /healthz` is open.

The key in a browser page is readable by anyone who loads the page (it is an
attribute of the element). The `allowedOrigins` check still stops other
websites' browsers from using it, but a copied key can be called from a script.
Use a **dev key** while building and in sandboxes, a **live key** in production,
and rotate or revoke a key in the console if it leaks.
If you do not want any key in the browser, put a small proxy on your own server
that adds the key to the §5 calls and point `service` at the proxy; the host's
consent calls (§3 below) should always be made server-to-server.

## 2. What the component does

1. Email or phone → sends a one-time code (`POST /v1/signup/start`).
2. 6-digit code → then nationality, birth month and birth year; the code and
   the profile go to the server in a single `POST /v1/signup/verify` (2 calls
   total for an adult).
3. Adult → shows "You're verified" and emits `ps-approved`.
4. Child → asks for a parent/guardian's email or phone, sends the guardian a
   code, and waits. The guardian enters the code and approves, or declines.
   While waiting the component polls `POST /v1/signup/status` no faster than
   once per 60 s (backing off on 429); the guardian can also use the same
   screen ("Check approval status").
5. Approved → `ps-approved`; declined → `ps-refused`.

The service rate limit is 5 calls per IP per minute; a full child sign-up
takes 4. The component never retries in a loop and shows the wait time when
the service answers 429.

### Events

All events bubble and cross the shadow boundary (`composed: true`).

```js
const el = document.querySelector("privacy-shield-signup");
el.addEventListener("ps-approved", (e) => {
  // e.detail = { status: "approved", consentId, decision, verification? }
  verifyWithBackend(e.detail.consentId);
});
el.addEventListener("ps-guardian-pending", (e) => {
  // e.detail = { consentId, guardianMasked, decision }
});
el.addEventListener("ps-refused", (e) => {
  // e.detail = { reason: "guardian_declined" | "withdrawn", consentId }
});
el.addEventListener("ps-error", (e) => {
  // e.detail = { code, message, status, retryAfterSeconds?, attemptsRemaining? }
});
```

| Event | Fired when |
| --- | --- |
| `ps-approved` | the person is verified as an adult, or the guardian approved |
| `ps-guardian-pending` | the guardian's one-time code was sent |
| `ps-refused` | guardian declined, or consent was withdrawn (`withdraw()`) |
| `ps-error` | any failed call (`code` is the server error code, e.g. `rate_limited`, `invalid_code`, `policy_version_mismatch`) |

### Methods and properties

| Member | Purpose |
| --- | --- |
| `el.withdraw()` | the person withdraws: calls `POST /v1/consent/withdraw` with the `subjectToken` kept in memory, shows "The consent was withdrawn.", emits `ps-refused { reason: "withdrawn" }`. Rejects if nothing has been verified. |
| `el.reset()` | clears state and timers, returns to the first step (e.g. to sign up someone else) |
| `el.status` | current step name: `contact`, `code`, `profile`, `guardian-contact`, `guardian-code`, `approved`, `refused` |
| `el.strings = { … }` | override any visible text (deep-merged with the English defaults; see `PrivacyShieldSignup.strings`) |

## 3. Host server: confirm approval before creating the account

**The sign-up calls from the browser are not proof of consent.** When the
host page hears `ps-approved`, ask the host's own backend, which calls the
Privacy Shield API with its API key, and unlock on the server's answer:

```js
// Host server (host key stays on the server)
const r = await fetch(`https://<api address>/v1/consents/${consentId}`, {
  headers: { Authorization: `Bearer ${process.env.PSHIELD_API_KEY}` },
});
const { consent } = await r.json();
if (consent.status === "approved" && consent.appId === "spread") {
  // create / unlock the account; store consent.id and consent.decision on it
}
```

- A child's record is `guardian_pending` until the guardian's code is entered — keep the account locked (the guardian screen polls until it changes).
- `refused` and `withdrawn` records must not have access; `GET /v1/consents/:id` returns the current status (deleted records return `404`).
- Read the decision from `consent.decision` (`outcome`, `age`, `adultAge`, `ruleIds`, `rulesVersion`) and the proof from `consent.verification.method` — never recompute age on the host.
- The host can withdraw (`POST /v1/consents/:id/withdraw`) or erase (`DELETE /v1/consents/:id`) with the same key; list with `GET /v1/consents`.

### Where the API key comes from

The Privacy Shield customer admin console, **API keys → generate** (the key is
shown once; the console stores only its SHA-256): a **dev key** (`ps_dev_…`)
for sandbox/testing and a **live key** (`ps_live_…`) for production. One key
per app; every `/v1` call — the component's sign-up calls and the host's
consent calls — must send it as `Authorization: Bearer <key>` (or `X-Api-Key`).
You can also use the app key from `node server/admin.mjs create-app` (stored
hashed in the service's `apps.json`). The service validates console keys with
the console when `PS_CONSOLE_URL` (or the `console` block in `apps.json`) is
configured, caching the answer for `PS_CONSOLE_CACHE_SECONDS` (default 30 s);
revoking a key in the console stops it working within that window. If the
console cannot be reached the API answers `503 console_unavailable` — treat it
like any other transient failure and retry with backoff. The service accepts
both `ps_dev_…` and `ps_live_…` keys and does not enforce the environment; use
`ps_live_…` for production hosts. The bundled demo page uses a fixed
`ps_demo_…` key that only exists inside the local `--demo` process.

## 4. Policy text

- The text the person agrees to is the app's policy text registered on the server (`policy.text`, `policy.version`, `policy.textId`) and shown in the component's `policy` slot.
- When the text changes: `node server/admin.mjs set-policy --apps apps.json --id spread --policy-file policy.txt --policy-version 2`, then update `policy-version="2"` on the element. Existing records keep the old text, version and hash they were created with.
- The guardian's message quotes the same text id, version and hash.

## 5. Theming and layout

Style only through CSS custom properties and `::part()`; no global CSS is
injected. Defaults inherit the host font and look neutral.

```css
privacy-shield-signup {
  --ps-bg: #111a2e;
  --ps-fg: #e6edf7;
  --ps-muted: #93a4bd;
  --ps-border: #2a3a55;
  --ps-input-bg: #0d1628;
  --ps-accent: #2dd4bf;
  --ps-accent-fg: #042f2e;
  --ps-accent-hover: #14b8a6;
  --ps-radius: 16px;
  --ps-max-width: 420px;
  --ps-font: inherit;
}
privacy-shield-signup::part(title) { letter-spacing: -0.02em; }
privacy-shield-signup::part(button primary) { text-transform: none; }
```

Variables: `--ps-bg`, `--ps-fg`, `--ps-muted`, `--ps-border`, `--ps-input-bg`,
`--ps-accent`, `--ps-accent-fg`, `--ps-accent-hover`, `--ps-accent-soft`,
`--ps-accent-ink`, `--ps-error`, `--ps-error-bg`, `--ps-error-border`,
`--ps-info-bg`, `--ps-success`, `--ps-success-bg`, `--ps-shadow`,
`--ps-radius`, `--ps-field-radius`, `--ps-padding`, `--ps-max-width`,
`--ps-font`, `--ps-font-size`.

Parts: `card`, `brand`, `steps`, `title`, `subtitle`, `error`, `notice`,
`field`, `label`, `input`, `select`, `button`, `button primary`, `link`,
`status`, `policy`.

## 6. Accessibility and size

- Every field has a visible `<label>`, errors use `role="alert"`, status/notice messages use `role="status"`, the current step is a progress list, keyboard focus is kept on the step title after each transition, and touch targets are at least 44 px.
- The card is fluid up to `--ps-max-width` (420 px) and fits a 360–390 px phone screen.
- No personal data appears in URLs, `localStorage`, `sessionStorage` or `console`; the sign-up state lives in memory only.

## 7. Test checklist before shipping

| Case | Expected |
| --- | --- |
| Adult (e.g. India, born 1990) | `ps-approved`; host backend `GET /v1/consents/:id` → `approved`; account unlocked |
| Child (e.g. India, born 2016) | guardian screen; host backend shows `guardian_pending`; account locked |
| Guardian approves with the emailed code | `ps-approved`; backend shows `approved`, `verification.method = guardian_email_otp` |
| Guardian declines | `ps-refused { reason: "guardian_declined" }`; backend `refused`; no account |
| Borderline month: birth month = current month, age exactly the threshold | treated as one year younger → child → guardian path |
| Wrong guardian code ×5 | input locks, shows "too many wrong codes" (`challenge_locked`) |
| Withdrawal | `withdraw()` → record `withdrawn`; host loses access |
| Dark theme and 390 px width | readable contrast, no horizontal scroll |
| Sixth call in a minute | friendly "too many requests" message with wait time, no crash |

The bundled demo page (`node server/server.mjs --demo`) exercises every row
with a local dev inbox instead of real email/SMS.
