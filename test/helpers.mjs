// Shared test helpers: a real HTTP server on an ephemeral port, a fake clock,
// an in-memory store and a notifier that captures one-time codes.

import { startService } from "../server/service.mjs";
import { sha256Hex } from "../server/tokens.mjs";
import { loadAgeRules } from "../rules/evaluate-age.mjs";

export const TEST_API_KEY = "ps_test_key_0123456789abcdef";
export const TEST_API_KEY_2 = "ps_test_key_other_app_9876543210";

export function testApp(overrides = {}) {
  return {
    id: "test-app",
    name: "Test App",
    allowedOrigins: ["https://host.example"],
    comparison: "strictest",
    retentionDays: 365,
    policy: { version: "1", textId: "test-policy-v1", text: "Test privacy policy text, version 1." },
    apiKeySha256: sha256Hex(TEST_API_KEY),
    ...overrides,
  };
}

export async function makeEnv({ apps = [testApp()], rateLimit = { limit: 1000, windowMs: 60_000 }, start = "2026-12-25T10:00:00Z", ...rest } = {}) {
  let current = new Date(start).getTime();
  const now = () => new Date(current);
  const sent = [];
  const notifier = async (message) => {
    const deliveryId = "dl_test_" + (sent.length + 1);
    sent.push({ ...message, deliveryId });
    return { deliveryId };
  };
  const env = await startService({
    apps,
    rules: loadAgeRules(),
    now,
    notifier,
    rateLimit,
    trustProxy: true,
    geoHeaders: ["x-ps-country"],
    port: 0,
    host: "127.0.0.1",
    ...rest,
  });
  let ipSeq = 0;
  const base = env.url;
  async function call(path, { method = "POST", body, headers = {}, ip, auth = true } = {}) {
    const h = { ...headers };
    if (!h.origin) h.origin = "https://host.example";
    if (auth && !h.authorization && !h["x-api-key"]) h.authorization = `Bearer ${TEST_API_KEY}`;
    const useIp = ip || `198.51.100.${(ipSeq = (ipSeq % 200) + 1)}`;
    if (!("x-forwarded-for" in h)) h["x-forwarded-for"] = useIp;
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, body: json };
  }
  return {
    ...env,
    call,
    sent,
    advance(ms) {
      current += ms;
    },
    setNow(iso) {
      current = new Date(iso).getTime();
    },
    now: () => new Date(current),
    lastCode(challengeId) {
      const m = [...sent].reverse().find((x) => x.challengeId === challengeId && x.code);
      return m && m.code;
    },
    close: env.close,
  };
}

export async function fullStart(env, { contact = { type: "email", value: "person@example.com" }, appId = "test-app", policyVersion = "1", geo = "IN", headers = {} } = {}) {
  const r = await env.call("/v1/signup/start", {
    body: { appId, policyVersion, contact },
    headers: { ...(geo ? { "x-ps-country": geo } : {}), ...headers },
  });
  if (r.status !== 202) throw new Error(`start failed: ${r.status} ${JSON.stringify(r.body)}`);
  const code = env.lastCode(r.body.challengeId);
  return { ...r.body, code };
}
