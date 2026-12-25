import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeEnv, fullStart, testApp, TEST_API_KEY } from "./helpers.mjs";
import { sha256Hex } from "../server/tokens.mjs";

const CONSOLE_KEY = "ps_dev_consoleissuedkey0123456789abcd";
const CONSOLE_KEY_PROD = "ps_live_consoleissuedkey0123456789ab";
const REVOKED_KEY = "ps_dev_revokedkey0123456789abcdefghij";
const UNKNOWN_KEY = "ps_dev_neverissued0123456789abcdefgh";
const OTHER_APP_KEY = "ps_test_key_other_app_9876543210";

async function startFakeConsole() {
  const valid = new Set([CONSOLE_KEY, CONSOLE_KEY_PROD]);
  const calls = [];
  let mode = "ok";
  const server = http.createServer((req, res) => {
    calls.push({ method: req.method, url: req.url, authorization: req.headers.authorization || "" });
    if (mode === "reset") {
      req.socket.destroy();
      return;
    }
    if (mode === "error") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "server" }));
      return;
    }
    const m = (req.headers.authorization || "").match(/^Bearer\s+(.+)$/);
    const key = m ? m[1].trim() : "";
    if (req.method === "POST" && req.url === "/api/api-keys/verify" && valid.has(key)) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ valid: true, environment: key.startsWith("ps_live_") ? "prod" : "dev", key_prefix: key.slice(0, 11), tenant: { slug: "kaveri", name: "Kaveri Coffee" } }));
      return;
    }
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ valid: false, error: "unauthorized" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    setMode(next) {
      mode = next;
    },
    revoke(key) {
      valid.delete(key);
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

async function approvedConsent(env, appId = "test-app") {
  const s = await fullStart(env, { appId, geo: "IN" });
  const v = await env.call("/v1/signup/verify", {
    body: { appId, challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 1990 } },
    headers: { "x-ps-country": "IN" },
  });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return v.body.consentId;
}

test("a console-issued key is accepted on host endpoints and maps to the configured app", async () => {
  const fake = await startFakeConsole();
  const env = await makeEnv({ console: { url: fake.url, appId: "test-app", cacheSeconds: 30 } });
  try {
    const id = await approvedConsent(env);
    const get = await env.call(`/v1/consents/${id}`, { method: "GET", headers: { authorization: `Bearer ${CONSOLE_KEY}` }, origin: "" });
    assert.equal(get.status, 200, JSON.stringify(get.body));
    assert.equal(get.body.consent.id, id);
    // X-Api-Key works the same way.
    const list = await env.call("/v1/consents", { method: "GET", headers: { "x-api-key": CONSOLE_KEY_PROD }, origin: "" });
    assert.equal(list.status, 200);
    assert.ok(list.body.consents.some((c) => c.id === id));
    // The local apps.json key still works and never touches the console.
    const local = await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${TEST_API_KEY}` }, origin: "" });
    assert.equal(local.status, 200);
    assert.equal(fake.calls.length, 2);
    assert.ok(fake.calls.every((c) => c.method === "POST" && c.url === "/api/api-keys/verify"));
    assert.ok(fake.calls.every((c) => /^Bearer ps_(dev|live)_/.test(c.authorization)));
  } finally {
    await env.close();
    await fake.close();
  }
});

test("the result is cached per key hash for cacheSeconds and re-checked after it", async () => {
  const fake = await startFakeConsole();
  const env = await makeEnv({ console: { url: fake.url, appId: "test-app", cacheSeconds: 30 } });
  try {
    const h = { authorization: `Bearer ${CONSOLE_KEY}` };
    for (let i = 0; i < 4; i++) {
      const r = await env.call("/v1/consents", { method: "GET", headers: h, origin: "" });
      assert.equal(r.status, 200);
    }
    assert.equal(fake.calls.length, 1);
    // Still inside the window: no new call.
    env.advance(29_000);
    assert.equal((await env.call("/v1/consents", { method: "GET", headers: h, origin: "" })).status, 200);
    assert.equal(fake.calls.length, 1);
    // Past the window: one more check, still valid.
    env.advance(2_000);
    assert.equal((await env.call("/v1/consents", { method: "GET", headers: h, origin: "" })).status, 200);
    assert.equal(fake.calls.length, 2);
  } finally {
    await env.close();
    await fake.close();
  }
});

test("unknown and revoked console keys get 401 and stop working within the cache window", async () => {
  const fake = await startFakeConsole();
  const env = await makeEnv({ console: { url: fake.url, appId: "test-app", cacheSeconds: 30 } });
  try {
    const unknown = await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${UNKNOWN_KEY}` }, origin: "" });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.error, "unauthorized");
    const revoked = await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${REVOKED_KEY}` }, origin: "" });
    assert.equal(revoked.status, 401);
    assert.equal(fake.calls.length, 2);

    // A live key works, then is revoked at the console.
    const ok = await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${CONSOLE_KEY}` }, origin: "" });
    assert.equal(ok.status, 200);
    fake.revoke(CONSOLE_KEY);
    // Cached as valid until the window ends.
    assert.equal((await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${CONSOLE_KEY}` }, origin: "" })).status, 200);
    env.advance(31_000);
    const after = await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${CONSOLE_KEY}` }, origin: "" });
    assert.equal(after.status, 401);
    assert.equal(after.body.error, "unauthorized");
    assert.equal(fake.calls.length, 4);

    // A failed rejection is cached too: a repeat inside the window does not call the console.
    const again = await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${CONSOLE_KEY}` }, origin: "" });
    assert.equal(again.status, 401);
    assert.equal(fake.calls.length, 4);
  } finally {
    await env.close();
    await fake.close();
  }
});

test("console failures fail closed with 503 console_unavailable and are not cached", async () => {
  const fake = await startFakeConsole();
  const env = await makeEnv({ console: { url: fake.url, appId: "test-app", cacheSeconds: 30 } });
  try {
    const h = { authorization: `Bearer ${CONSOLE_KEY}` };
    fake.setMode("error");
    const err = await env.call("/v1/consents", { method: "GET", headers: h, origin: "" });
    assert.equal(err.status, 503);
    assert.equal(err.body.error, "console_unavailable");
    assert.ok(err.headers.get("retry-after"));
    assert.equal(fake.calls.length, 1);

    fake.setMode("reset");
    const down = await env.call("/v1/consents", { method: "GET", headers: h, origin: "" });
    assert.equal(down.status, 503);
    assert.equal(down.body.error, "console_unavailable");

    // Recovery needs no wait: the failure was not cached.
    fake.setMode("ok");
    const ok = await env.call("/v1/consents", { method: "GET", headers: h, origin: "" });
    assert.equal(ok.status, 200);
  } finally {
    await env.close();
    await fake.close();
  }
});

test("console-verified keys get access only to the app they map to, on host and browser endpoints alike", async () => {
  const fake = await startFakeConsole();
  const other = testApp({
    id: "other-app",
    name: "Other App",
    allowedOrigins: ["https://other.example"],
    policy: { version: "1", text: "Other app policy text.", textId: "other-v1" },
    apiKeySha256: sha256Hex(OTHER_APP_KEY),
  });
  const env = await makeEnv({ apps: [testApp(), other], console: { url: fake.url, appId: "other-app", cacheSeconds: 30 } });
  try {
    const id = await approvedConsent(env, "test-app");
    const writer = { authorization: `Bearer ${CONSOLE_KEY}` };
    const hidden = await env.call(`/v1/consents/${id}`, { method: "GET", headers: writer, origin: "" });
    assert.equal(hidden.status, 404);
    const list = await env.call("/v1/consents", { method: "GET", headers: writer, origin: "" });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.consents, []);
    // The other app's own local key still sees its own (empty) list without the console.
    const before = fake.calls.length;
    const localOther = await env.call("/v1/consents", { method: "GET", headers: { authorization: `Bearer ${OTHER_APP_KEY}` }, origin: "" });
    assert.equal(localOther.status, 200);
    assert.equal(fake.calls.length, before);
    // A browser endpoint with a local key never calls the console.
    const s = await fullStart(env, { appId: "test-app", geo: "IN" });
    assert.ok(s.challengeId.startsWith("ch_"));
    assert.equal(fake.calls.length, before);
    // A console key is accepted on browser endpoints for the console's app...
    const callsBefore = fake.calls.length;
    const cs = await env.call("/v1/signup/start", {
      body: { appId: "other-app", policyVersion: "1", contact: { type: "email", value: "console-browser@example.com" } },
      headers: { authorization: `Bearer ${CONSOLE_KEY_PROD}`, origin: "https://other.example" },
    });
    assert.equal(cs.status, 202, JSON.stringify(cs.body));
    assert.equal(fake.calls.length, callsBefore + 1);
    // ...but cannot be used for an app it does not map to.
    const wrongApp = await env.call("/v1/signup/start", {
      body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "console-browser2@example.com" } },
      headers: { authorization: `Bearer ${CONSOLE_KEY_PROD}` },
    });
    assert.equal(wrongApp.status, 403);
    assert.equal(wrongApp.body.error, "app_mismatch");
    assert.equal(fake.calls.length, callsBefore + 1);
  } finally {
    await env.close();
    await fake.close();
  }
});

test("console config is validated at startup", async () => {
  const two = [testApp(), testApp({ id: "other-app", name: "Other", policy: { version: "1", text: "Other.", textId: "o" }, apiKeySha256: sha256Hex(OTHER_APP_KEY) })];
  await assert.rejects(() => makeEnv({ apps: two, console: { url: "http://127.0.0.1:1" } }), /appId is required/);
  await assert.rejects(() => makeEnv({ apps: two, console: { url: "http://127.0.0.1:1", appId: "nope" } }), /unknown app nope/);
  await assert.rejects(() => makeEnv({ console: { url: "ftp://example" } }), /http\(s\) url/);
  // With a single app the appId may be omitted.
  const env = await makeEnv({ console: { url: "http://127.0.0.1:1", cacheSeconds: 0 } });
  try {
    assert.equal(env.service.console.appId, "test-app");
    assert.equal(env.service.console.cacheMs, 0);
  } finally {
    await env.close();
  }
});
