# Prompt for coding agents: build a Privacy Shield sign-up client with your API key

Give the prompt below to the coding agent inside your app's repository. Fill in
the four `<>` values first. The app id, policy version and service URL come
from the operator who runs the Privacy Shield sign-up service; the API key is
either generated in the Privacy Shield customer admin console (API keys →
generate dev or prod: `ps_dev_…` / `ps_live_…`) or issued once by the operator
CLI (`node server/admin.mjs create-app --apps apps.json --id <appId> ...` prints
the `ps_live_…` key). Either way it must be kept in your **server** environment only.

```text
I want to add Privacy Shield's age-aware sign-up to my app using its HTTP API.
The age rules and consent logic live on the Privacy Shield server; my app must
not re-implement or second-guess them.

Read these files first (skip the fetch if they already exist in this repo):
- spec/SPEC.md (or https://raw.githubusercontent.com/PShield-site/pshield.site-signup-components/main/spec/SPEC.md)
- spec/conformance/age-cases.json (21 pure age-decision cases)
- spec/conformance/flows.json (8 multi-step HTTP flows with exact expectations)
- spec/conformance/run.mjs (reference runner, Node >= 20, no dependencies)

My settings:
- Service base URL: <https://your-service-host>   (local demo: node server/server.mjs --demo → http://127.0.0.1:8787)
- appId: <APP_ID>
- policyVersion: <POLICY_VERSION>
- API key: stored in my server environment as PSHIELD_API_KEY (issued from the
  Privacy Shield admin console). Never put it in browser or mobile code, HTML,
  URLs, logs, test fixtures or commits. I will paste it into my server env
  myself.
- My stack: <e.g. React + Express, Next.js, Flutter, Django, SwiftUI, ...>

What to build:
1. Sign-up screens/component in my stack that call only the §5 browser
   endpoints of the spec:
   - POST /v1/signup/start  (email or phone → 6-digit code)
   - POST /v1/signup/verify (code + nationality ISO alpha-2 + birth month and
     year, in ONE call; resend via /v1/signup/resend)
   - Use the server's response: status "approved" → done; status
     "guardian_required" → collect a parent/guardian email or phone, call
     POST /v1/signup/guardian/challenge, then either wait for the guardian to
     enter the code (POST /v1/signup/guardian/decision approve=true) or let
     them check POST /v1/signup/status — never poll faster than once per 60 s
     and back off on 429. A guardian decline (approve=false) is final.
   - Collect email/phone, nationality, birth month and birth year only. Never
     ask for the day of birth. Never compute age or decide adult/child in my
     code; display the decision object the server returns.
   - Call POST /v1/consent/withdraw when the person withdraws (needs the
     subjectToken returned by verify; keep it in memory, not in URL/storage).
2. Host-side gate in my OWN backend using the API key (server-to-server only):
   after the browser says approved, call GET /v1/consents/:id and create or
   unlock the account only when consent.status === "approved" and
   consent.appId matches. Keep the account locked while status is
   "guardian_pending"; refused and withdrawn records get no access. Also wire
   GET /v1/consents for listing and POST /v1/consents/:id/withdraw or
   DELETE /v1/consents/:id for host-side withdrawal/erasure.
3. Handle every error code in §9 of the spec. On 429 show retryAfterSeconds and
   wait (limit: 5 calls per IP per minute; an adult sign-up is 2 calls, a child
   sign-up is 4). Handle 409 policy_version_mismatch (tell me to bump
   policyVersion), 400 invalid_code with attemptsRemaining, 423
   challenge_locked, 410 challenge_expired/challenge_used, 403
   origin_not_allowed, 404 unknown_app, 503 console_unavailable (the service
   could not check the API key with the admin console right now — retry the
   host call with backoff after Retry-After).
4. Accessibility and polish: visible labels, role="alert" for errors,
   role="status" for notices, 44 px touch targets, fits 360–390 px wide, no
   personal data in URLs, localStorage, sessionStorage or console logs, styling
   through the host app's normal theming and all text replaceable.
5. Prove it behaves the same as the reference:
   - Run the conformance suite against the bundled conformance server:
       node server/server.mjs --conformance
       node spec/conformance/run.mjs --url http://127.0.0.1:8787 --api-key ps_conformance_local_only_not_a_real_key_5e2d7c1a
     Expect 28 pass / 0 fail / 1 skipped in --url mode (29/29 in-process with
     node spec/conformance/run.mjs).
   - Then smoke-test my client against my real service with my appId and
     policyVersion (adult, borderline birth month, child + guardian approve,
     guardian decline, wrong code, withdrawal).
   - Show me the actual output. Report any step you could not run as "not run"
     instead of claiming success. Do not print my API key.
```

`spec/SPEC.md` is the single source of truth; if the spec and your code ever
disagree, the spec wins.
