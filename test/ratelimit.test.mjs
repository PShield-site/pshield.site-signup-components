import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, testApp, TEST_API_KEY } from "./helpers.mjs";
import { createRateLimiter, DEFAULT_LIMIT, DEFAULT_WINDOW_MS } from "../server/ratelimit.mjs";

const HOST = { authorization: `Bearer ${TEST_API_KEY}` };
const IP = "203.0.113.7";

test("defaults are 5 calls per IP per 60 seconds and the service reports them", async () => {
  assert.equal(DEFAULT_LIMIT, 5);
  assert.equal(DEFAULT_WINDOW_MS, 60_000);
  const env = await makeEnv({ rateLimit: { limit: 5, windowMs: 60_000 } });
  try {
    const h = await env.call("/healthz", { method: "GET", origin: "" });
    assert.equal(h.status, 200);
    assert.equal(h.body.ok, true);
    assert.equal(h.body.service, "pshield-signup");
    assert.deepEqual(h.body.rateLimit, { limit: 5, windowMs: 60_000 });
  } finally {
    await env.close();
  }
});

test("a sixth call in the same minute from the same IP is refused with 429 and retry guidance", async () => {
  const env = await makeEnv({ rateLimit: { limit: 5, windowMs: 60_000 } });
  try {
    for (let i = 0; i < 5; i += 1) {
      const r = await env.call("/v1/consents", { method: "GET", headers: HOST, origin: "", ip: IP });
      assert.equal(r.status, 200, `call ${i + 1}`);
      assert.equal(r.headers.get("ratelimit-limit"), "5");
      assert.equal(r.headers.get("ratelimit-remaining"), String(4 - i));
      assert.ok(Number(r.headers.get("ratelimit-reset")) >= 1);
    }
    const blocked = await env.call("/v1/consents", { method: "GET", headers: HOST, origin: "", ip: IP });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, "rate_limited");
    assert.ok(blocked.body.retryAfterSeconds >= 1 && blocked.body.retryAfterSeconds <= 60);
    assert.equal(blocked.headers.get("retry-after"), String(blocked.body.retryAfterSeconds));
    assert.equal(blocked.headers.get("ratelimit-limit"), "5");
    assert.equal(blocked.headers.get("ratelimit-remaining"), "0");

    // Another IP is unaffected.
    const other = await env.call("/v1/consents", { method: "GET", headers: HOST, origin: "", ip: "203.0.113.8" });
    assert.equal(other.status, 200);
    assert.equal(other.headers.get("ratelimit-remaining"), "4");
  } finally {
    await env.close();
  }
});

test("the window is one minute: the first call frees up after 60 seconds", async () => {
  const env = await makeEnv({ rateLimit: { limit: 5, windowMs: 60_000 } });
  try {
    const hit = () => env.call("/v1/consents", { method: "GET", headers: HOST, origin: "", ip: IP });
    assert.equal((await hit()).status, 200);
    env.advance(10_000);
    for (let i = 0; i < 4; i += 1) assert.equal((await hit()).status, 200);
    const blocked = await hit();
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.retryAfterSeconds, 50);
    // Rejected attempts do not extend the window.
    env.advance(49_000);
    assert.equal((await hit()).status, 429);
    env.advance(1_000);
    const ok = await hit();
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("ratelimit-remaining"), "0");
  } finally {
    await env.close();
  }
});

test("preflight OPTIONS and /healthz do not consume the allowance; failed calls do", async () => {
  const env = await makeEnv({ rateLimit: { limit: 5, windowMs: 60_000 } });
  try {
    for (let i = 0; i < 8; i += 1) {
      const pre = await fetch(env.url + "/v1/signup/start", {
        method: "OPTIONS",
        headers: { origin: "https://host.example", "access-control-request-method": "POST", "x-forwarded-for": IP },
      });
      assert.equal(pre.status, 204);
    }
    const health = await fetch(env.url + "/healthz", { headers: { "x-forwarded-for": IP } });
    assert.equal(health.status, 200);

    // Validation failures still count against the IP.
    for (let i = 0; i < 5; i += 1) {
      const bad = await env.call("/v1/signup/start", {
        body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "nope" } },
        ip: IP,
      });
      assert.equal(bad.status, 400, `call ${i + 1}`);
    }
    const blocked = await env.call("/v1/signup/start", {
      body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "nope" } },
      ip: IP,
    });
    assert.equal(blocked.status, 429);
  } finally {
    await env.close();
  }
});

test("browser calls and host API-key calls from the same IP share one allowance", async () => {
  const env = await makeEnv({ apps: [testApp()], rateLimit: { limit: 5, windowMs: 60_000 } });
  try {
    for (let i = 0; i < 3; i += 1) {
      const r = await env.call("/v1/signup/start", {
        body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: `share${i}@example.com` } },
        ip: IP,
      });
      assert.equal(r.status, 202, `start ${i + 1}`);
    }
    for (let i = 0; i < 2; i += 1) {
      const r = await env.call("/v1/consents", { method: "GET", headers: HOST, origin: "", ip: IP });
      assert.equal(r.status, 200, `host ${i + 1}`);
    }
    const browserBlocked = await env.call("/v1/signup/start", {
      body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "blocked@example.com" } },
      ip: IP,
    });
    assert.equal(browserBlocked.status, 429);
    const hostBlocked = await env.call("/v1/consents", { method: "GET", headers: HOST, origin: "", ip: IP });
    assert.equal(hostBlocked.status, 429);
  } finally {
    await env.close();
  }
});

test("the limit is configurable and the limiter can be reset", async () => {
  const env = await makeEnv({ rateLimit: { limit: 2, windowMs: 10_000 } });
  try {
    const hit = () => env.call("/v1/consents", { method: "GET", headers: HOST, origin: "", ip: IP });
    assert.equal((await hit()).status, 200);
    assert.equal((await hit()).status, 200);
    assert.equal((await hit()).status, 429);
    env.service.limiter.reset();
    assert.equal((await hit()).status, 200);
  } finally {
    await env.close();
  }

  let t = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => t });
  const first = limiter.check("a");
  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 1);
  const second = limiter.check("a");
  assert.equal(second.allowed, true);
  assert.equal(second.remaining, 0);
  const denied = limiter.check("a");
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterSeconds, 1);
  t = 1000;
  assert.equal(limiter.check("a").allowed, true);
});
