import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, fullStart, testApp, TEST_API_KEY, TEST_API_KEY_2 } from "./helpers.mjs";

const app2 = testApp({
  id: "other-app",
  name: "Other App",
  allowedOrigins: ["https://other.example"],
  policy: { version: "1", text: "Other app policy text.", textId: "other-v1" },
  apiKeySha256: undefined,
  // Distinct key for the second app.
});

test("host endpoints refuse missing, malformed and wrong API keys with 401", async () => {
  const env = await makeEnv({ apps: [testApp(), { ...app2, apiKeySha256: (await import("../server/tokens.mjs")).sha256Hex(TEST_API_KEY_2) }] });
  try {
    for (const headers of [{}, { authorization: "Bearer" }, { authorization: "Bearer wrong-key" }, { authorization: "Basic abc" }, { "x-api-key": "wrong" }, { authorization: `Bearer ${TEST_API_KEY}x` }]) {
      const r = await env.call("/v1/consents", { method: "GET", headers, origin: "", auth: false });
      assert.equal(r.status, 401, JSON.stringify(headers));
      assert.equal(r.body.error, "unauthorized");
    }
    // The API key is not accepted as a query string or body field on GET list.
    const q = await env.call(`/v1/consents?apiKey=${TEST_API_KEY}`, { method: "GET", origin: "", auth: false });
    assert.equal(q.status, 401);
  } finally {
    await env.close();
  }
});

test("every browser endpoint refuses a missing or invalid API key with 401 and accepts the app's key", async () => {
  const env = await makeEnv({ apps: [testApp(), { ...app2, apiKeySha256: (await import("../server/tokens.mjs")).sha256Hex(TEST_API_KEY_2) }] });
  try {
    const paths = [
      "/v1/signup/start",
      "/v1/signup/resend",
      "/v1/signup/verify",
      "/v1/signup/guardian/challenge",
      "/v1/signup/guardian/decision",
      "/v1/signup/status",
      "/v1/consent/withdraw",
    ];
    for (const path of paths) {
      for (const headers of [{}, { authorization: "Bearer wrong-key" }, { authorization: "Basic abc" }, { "x-api-key": "wrong" }, { authorization: `Bearer ${TEST_API_KEY_2}` }]) {
        const r = await env.call(path, { body: { appId: "test-app" }, headers, auth: false });
        // A key belonging to another app is authenticated, then refused for this appId.
        if (headers.authorization === `Bearer ${TEST_API_KEY_2}`) {
          assert.equal(r.status, 403, `${path} ${JSON.stringify(headers)}`);
          assert.equal(r.body.error, "app_mismatch");
        } else {
          assert.equal(r.status, 401, `${path} ${JSON.stringify(headers)}`);
          assert.equal(r.body.error, "unauthorized");
        }
      }
    }
    // The app's own key (Bearer or X-Api-Key) lets the call through, with the allowed origin.
    const s = await fullStart(env, { geo: "IN" });
    assert.ok(s.challengeId.startsWith("ch_"));
    const x = await env.call("/v1/signup/status", {
      body: { appId: "test-app", consentId: "cs_missing_consent", subjectToken: "wrong" },
      headers: { "x-api-key": TEST_API_KEY },
    });
    assert.equal(x.status, 404);
    assert.equal(x.body.error, "not_found");
  } finally {
    await env.close();
  }
});

test("browser endpoints check the key's app against the body appId", async () => {
  const env = await makeEnv();
  try {
    const noApp = await env.call("/v1/signup/start", { body: { policyVersion: "1", contact: { type: "email", value: "a@example.com" } } });
    assert.equal(noApp.status, 400);
    assert.equal(noApp.body.error, "validation_error");
    const unknown = await env.call("/v1/signup/start", { body: { appId: "no-such-app", policyVersion: "1", contact: { type: "email", value: "a@example.com" } } });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error, "unknown_app");
    // The app's own key cannot be used from an origin that is not allowed for the app.
    const badOrigin = await env.call("/v1/signup/start", {
      body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "a@example.com" } },
      headers: { origin: "https://evil.example" },
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.body.error, "origin_not_allowed");
  } finally {
    await env.close();
  }
});

test("host endpoints accept Bearer and X-Api-Key, and return the consent", async () => {
  const env = await makeEnv();
  try {
    const s = await fullStart(env, { geo: "IN" });
    const v = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    const id = v.body.consentId;
    const a = await env.call(`/v1/consents/${id}`, { method: "GET", headers: { authorization: `Bearer ${TEST_API_KEY}` }, origin: "" });
    assert.equal(a.status, 200);
    const b = await env.call(`/v1/consents/${id}`, { method: "GET", headers: { "x-api-key": TEST_API_KEY }, origin: "" });
    assert.equal(b.status, 200);
    assert.equal(b.body.consent.id, id);
    const list = await env.call("/v1/consents", { method: "GET", headers: { "x-api-key": TEST_API_KEY }, origin: "" });
    assert.equal(list.status, 200);
    assert.ok(list.body.consents.some((c) => c.id === id));
    assert.ok(list.body.consents.every((c) => c.subjectTokenHash === undefined));
  } finally {
    await env.close();
  }
});

test("one application's key cannot see, withdraw or delete another application's consents", async () => {
  const tokens = await import("../server/tokens.mjs");
  const env = await makeEnv({ apps: [testApp(), { ...app2, apiKeySha256: tokens.sha256Hex(TEST_API_KEY_2) }] });
  try {
    const s = await fullStart(env, { geo: "IN" });
    const v = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    const id = v.body.consentId;
    const other = { authorization: `Bearer ${TEST_API_KEY_2}` };
    const get = await env.call(`/v1/consents/${id}`, { method: "GET", headers: other, origin: "" });
    assert.equal(get.status, 404);
    assert.equal(get.body.error, "not_found");
    const w = await env.call(`/v1/consents/${id}/withdraw`, { method: "POST", body: {}, headers: other, origin: "" });
    assert.equal(w.status, 404);
    const del = await env.call(`/v1/consents/${id}`, { method: "DELETE", headers: other, origin: "" });
    assert.equal(del.status, 404);
    const list = await env.call("/v1/consents", { method: "GET", headers: other, origin: "" });
    assert.equal(list.status, 200);
    assert.ok(!list.body.consents.some((c) => c.id === id));
    // The rightful app still sees it, untouched.
    const own = await env.call(`/v1/consents/${id}`, { method: "GET", headers: { authorization: `Bearer ${TEST_API_KEY}` }, origin: "" });
    assert.equal(own.status, 200);
    assert.equal(own.body.consent.status, "approved");
  } finally {
    await env.close();
  }
});

test("an origin is never a substitute for an API key on any endpoint, and reset paths stay unreachable", async () => {
  const env = await makeEnv();
  try {
    // A host endpoint called with only an allowed browser origin is still 401.
    const r = await env.call("/v1/consents", { method: "GET", origin: "https://host.example", auth: false });
    assert.equal(r.status, 401);
    // A browser endpoint called with an allowed origin but no key is 401 too.
    const b = await env.call("/v1/signup/start", {
      body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "nokey@example.com" } },
      headers: { origin: "https://host.example" },
      auth: false,
    });
    assert.equal(b.status, 401);
    assert.equal(b.body.error, "unauthorized");
    // The reset cannot be triggered through the public API surface.
    for (const path of ["/v1/consents/__reset", "/v1/reset", "/v1/admin/reset"]) {
      const x = await env.call(path, { method: "POST", body: {}, headers: { authorization: `Bearer ${TEST_API_KEY}` }, origin: "" });
      assert.ok([404, 405].includes(x.status), `${path} -> ${x.status}`);
    }
  } finally {
    await env.close();
  }
});

test("conformance and demo endpoints are off unless explicitly enabled", async () => {
  const env = await makeEnv();
  try {
    const mail = await env.call("/__conformance/mailbox", { body: { challengeId: "ch_x" }, origin: "" });
    assert.equal(mail.status, 404);
    const reset = await env.call("/__conformance/reset", { body: {}, origin: "" });
    assert.equal(reset.status, 404);
    const box = await env.call("/__demo/mailbox", { method: "GET", origin: "" });
    assert.equal(box.status, 404);
    const check = await env.call("/__demo/host-check", { body: { appId: "test-app", consentId: "cs_x" }, origin: "" });
    assert.equal(check.status, 404);
  } finally {
    await env.close();
  }
});
