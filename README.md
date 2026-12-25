# Privacy Shield sign-up components

A drop-in sign-up step that collects a verified contact, nationality and birth
month/year, then **the server decides** whether the person is an adult or a
child and, for a child, waits for a parent or guardian to approve with their
own one-time code. It records the consent (who, what policy text and version,
when, how verified), lets the person or the host withdraw it, and expires it on
a retention clock.

- **One web component, plain JavaScript** — `<privacy-shield-signup>`, a custom element with Shadow DOM, no framework, no build step.
- **One server service, one API** — age rules, consent logic, one-time codes, rate limiting and consent records live behind `/v1` (see [spec/SPEC.md](spec/SPEC.md)). Nothing is duplicated in clients. **Every `/v1` call requires an API key** (dev or live, issued in the customer admin console); only `GET /healthz` is open.
- **No dependencies** — Node.js ≥ 20 standard library only (`node:http`, `node:crypto`, `node:test`).
- **Open conformance suite** — language-neutral age and HTTP flow cases (`spec/conformance/`) so a thin client for mobile or another backend can be generated and proven to behave the same.

First host app: Spread. The bundled demo page stands in for it.

## Layout

```text
component/privacy-shield-signup.js   the web component (self-contained, 249-country list embedded)
demo/index.html                      Spread demo host page: dev inbox, host-backend check, event log
server/service.mjs                   the API (staff: request handling, age decision, consent records)
server/server.mjs                    CLI: node server/server.mjs [--demo] [--conformance]
server/admin.mjs                     operator CLI: create-app, set-policy, list-apps, show-consent, sweep
server/ratelimit.mjs,tokens.mjs,store.mjs,demo-app.mjs
rules/age-rules.v1.json              26 sourced, versioned age rules + default 18
rules/evaluate-age.mjs               pure age evaluator used by the server, tests and conformance runner
data/countries.v1.json               ISO 3166-1 alpha-2 country list (249)
spec/SPEC.md                         the API contract (v1)
spec/conformance/age-cases.json      21 age-decision cases
spec/conformance/flows.json          9 multi-step HTTP flow cases
spec/conformance/run.mjs             reference runner
test/                                node:test suites (age, signup, ratelimit, auth, console-auth)
INTEGRATION.md                       host-app integration guide
AGENT-PROMPT.md                      copy-paste prompt for a coding agent to build a thin client in another stack with your API key
screenshots/                         14 captures of the demo page driven in Chrome (adult, borderline child, guardian approve/decline, dark, 390 px, rate limit)
```

## Quick start

```bash
node --test test/                 # 43 tests: age rules, sign-up flows, rate limit, auth, console keys
node spec/conformance/run.mjs     # 30 checks: 21 age cases + 9 HTTP flows
node server/server.mjs --demo     # http://127.0.0.1:8787/ — demo page + API (local only)
```

Production-style start:

```bash
# 1. create an app (prints the API key once; only its SHA-256 is stored)
node server/admin.mjs create-app --apps .data/apps.json --id spread --name "Spread" \
  --origins https://spread.example,http://localhost:3000 \
  --policy-file policy.txt --policy-version 1 --comparison strictest --retention-days 365

# 2. run the service (accepts the keys generated in the customer admin console too)
PS_APPS=.data/apps.json PS_STORE=.data/store.json PS_TRUST_PROXY=1 \
  PS_CONSOLE_URL=https://console.pshield.site PS_CONSOLE_APP=spread node server/server.mjs
```

`PS_CONSOLE_URL` (or a `"console": { "url", "appId", "cacheSeconds" }` block in
`apps.json`) makes the service accept keys generated in the Privacy Shield
customer admin console (`ps_dev_…` / `ps_live_…`) in addition to its own
`apps.json` keys. Each console key is checked with
`POST {PS_CONSOLE_URL}/api/api-keys/verify` (the key travels as a Bearer
header) and the answer is cached per key hash for `PS_CONSOLE_CACHE_SECONDS`
(default 30) — a revoked key stops working within that window. The console
never sends the key hash back to the service; `PS_CONSOLE_APP` decides which
app's consents the console key may read (optional when only one app is
configured). If the console is unreachable the host call answers
`503 console_unavailable` (fail closed). See SPEC §3 "Console keys".

`PS_TRUST_PROXY=1` makes the service read `X-Forwarded-For` and the geo headers
`cf-ipcountry`, `x-vercel-ip-country`, `x-ps-country` (in that order) from the
edge proxy. Make sure your edge overwrites those headers rather than appending
to what the client sent. Without a trusted header the location is unknown and
the default age of 18 applies.

### Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | listen address |
| `PS_APPS` | — | path to `apps.json` (created by `admin.mjs create-app`) |
| `PS_STORE` | in-memory | path to `store.json` (atomic writes, mode 0600). Without it, records vanish on restart |
| `PS_TRUST_PROXY` | off | trust `X-Forwarded-For` + CDN geo headers |
| `PS_RATE_LIMIT` / `PS_RATE_WINDOW_MS` | `5` / `60000` | per-IP sliding window across all `/v1` calls |
| `PS_DEMO` / `--demo` | off | adds the demo app and serves the demo page (local only) |
| `PS_CONFORMANCE` / `--conformance` | off | adds conformance apps, `/__conformance/mailbox`, lifts the rate limit unless set (never in production) |
| `PS_CONSOLE_URL` | off | customer admin console base URL; enables console-issued API keys (e.g. `https://console.pshield.site`) |
| `PS_CONSOLE_APP` | sole app | which app's consents a console-issued key may use; required when more than one app is configured |
| `PS_CONSOLE_CACHE_SECONDS` | `30` | how long a console key decision is cached; `0` re-checks every call |
| `PS_ACCESS_LOG` | on | `0` silences the access log (method, path, status, ms — never bodies) |

## How it works

1. **Start** — the person enters email or phone; the service sends a 6-digit code (10 min TTL, 5 attempts, 30 s resend cooldown, max 5 sends).
2. **Verify** — one call carries the code, nationality and birth month/year. The server computes the age with the borderline rule (birth month is the current month → younger age), compares the adult age for nationality and for the server-detected location (higher wins by default), and decides.
3. **Adult** — consent recorded as `approved`; host unlocks the account.
4. **Child** — `guardian_pending`; the person enters a guardian's email/phone; the guardian gets a code and the policy text reference; only the guardian's code approves. A guardian decline is final (`refused`).
5. **After** — the person can withdraw with their `subjectToken`; the host can read, withdraw or erase with its API key; records expire per retention.

See [spec/SPEC.md](spec/SPEC.md) for request/response shapes, error codes and
the age table, and [INTEGRATION.md](INTEGRATION.md) for wiring the component
into a host app.

## Notes on the age table

The 26 rules were extracted from this project's law packs (`children.age`,
`consent`) with their sources. 7 rules (`eu`, `za`, `md`, `ge`, `bz`, `so`,
`jm`) are the project's `verified` tier; the other 19 are `provisional` and
say so in their `basis` text. India (`IN`, 18, DPDP Act 2023 s.9(1)) is
`provisional` in the law-pack dump even though its basis is settled — the
table keeps the tier honest. Anything not listed, including 4 sub-national
packs from the law-pack corpus, falls back to 18. Counsel review of the
provisional rules is required before relying on them; see
`PRIVACY-SHIELD-COMPONENT.md` in the project root for the open legal questions
(verifiable guardian consent, nationality × location interaction, limits on
processing a child's data after consent).

## Status

Built and locally verified. Published at
`https://github.com/PShield-site/pshield.site-signup-components`.
