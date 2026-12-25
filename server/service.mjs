// Privacy Shield sign-up service. One HTTP API, no dependencies.
// All /v1 calls are rate limited per client IP (default 5 per minute) and
// host data endpoints additionally require an app API key.

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import { loadAgeRules, evaluateAge, ruleFor } from "../rules/evaluate-age.mjs";
import {
  newId,
  newOtp,
  hashCode,
  newToken,
  sha256Hex,
  safeEqualHex,
  safeEqualString,
  maskContact,
} from "./tokens.mjs";
import { createStore } from "./store.mjs";
import { createRateLimiter, DEFAULT_LIMIT, DEFAULT_WINDOW_MS } from "./ratelimit.mjs";

export const SERVICE_VERSION = "1.1.0";
export const API_PREFIX = "/v1";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?\d{7,15}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

const OTP_TTL_MS = 10 * 60_000;
const OTP_MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 30_000;
const MAX_SENDS = 5;
const PENDING_TTL_DAYS = 7;
const SHORT_RETENTION_DAYS = 30;
const BODY_LIMIT = 16 * 1024;
const CONSOLE_KEY_RE = /^ps_(dev|live)_[A-Za-z0-9_-]{16,64}$/;
const CONSOLE_CACHE_MAX = 500;
const BROWSER_PATHS = new Set([
  "/v1/signup/start",
  "/v1/signup/resend",
  "/v1/signup/verify",
  "/v1/signup/guardian/challenge",
  "/v1/signup/guardian/decision",
  "/v1/signup/status",
  "/v1/consent/withdraw",
]);

class HttpError extends Error {
  constructor(status, code, message, extra = {}, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.headers = headers;
  }
}

function normalizeContact(raw) {
  if (!raw || typeof raw !== "object") return null;
  const type = raw.type;
  const valueRaw = typeof raw.value === "string" ? raw.value.trim() : "";
  if (type === "email") {
    const value = valueRaw.toLowerCase();
    if (value.length > 254 || !EMAIL_RE.test(value)) return null;
    return { type, value };
  }
  if (type === "phone") {
    let value = valueRaw.replace(/[\s\-().]/g, "");
    if (!PHONE_RE.test(value)) return null;
    if (!value.startsWith("+")) value = "+" + value;
    return { type, value };
  }
  return null;
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

function parseCookies(header) {
  const out = {};
  if (typeof header !== "string") return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function normalizeApp(app, rules) {
  if (!app?.id || !app?.policy?.text || !app?.policy?.version) {
    throw new Error("app config needs id, policy.version and policy.text");
  }
  if (!Array.isArray(app.allowedOrigins)) throw new Error(`app ${app.id}: allowedOrigins required`);
  const comparison = app.comparison ?? rules.comparison.default;
  if (!rules.comparison.allowed.includes(comparison)) throw new Error(`app ${app.id}: bad comparison`);
  const textSha256 = sha256Hex(app.policy.text);
  if (app.policy.sha256 && app.policy.sha256 !== textSha256) throw new Error(`app ${app.id}: policy.sha256 mismatch`);
  if (!/^[0-9a-f]{64}$/.test(app.apiKeySha256 || "")) throw new Error(`app ${app.id}: apiKeySha256 required`);
  const retentionDays = Number.isInteger(app.retentionDays) && app.retentionDays > 0 ? app.retentionDays : 365;
  return {
    ...app,
    comparison,
    retentionDays,
    policy: { version: String(app.policy.version), textId: app.policy.textId || `policy-${app.policy.version}`, sha256: textSha256, text: app.policy.text },
  };
}

function normalizeConsole(raw, apps) {
  if (!raw) return null;
  if (typeof raw.url !== "string" || !/^https?:\/\//.test(raw.url)) throw new Error("console config needs an http(s) url");
  const url = raw.url.replace(/\/+$/, "");
  let appId = raw.appId;
  if (!appId) {
    if (apps.size !== 1) throw new Error("console config: appId is required when more than one app is configured");
    appId = [...apps.keys()][0];
  }
  if (!apps.has(appId)) throw new Error(`console config: unknown app ${appId}`);
  const cacheSeconds = raw.cacheSeconds === undefined ? 30 : Number(raw.cacheSeconds);
  if (!Number.isFinite(cacheSeconds) || cacheSeconds < 0) throw new Error("console config: cacheSeconds must be a number >= 0");
  const timeoutMs = Number(raw.timeoutMs) > 0 ? Number(raw.timeoutMs) : 3000;
  return { url, appId, cacheMs: cacheSeconds * 1000, timeoutMs };
}

export function createService(options = {}) {
  const rules = options.rules || loadAgeRules();
  const store = options.store || createStore({ file: options.storeFile || null });
  const now = options.now || (() => new Date());
  const nowMs = () => now().getTime();
  const trustProxy = Boolean(options.trustProxy);
  const demoMode = Boolean(options.demoMode);
  const conformanceMode = Boolean(options.conformanceMode);
  const geoHeaders = (options.geoHeaders || []).map((h) => String(h).toLowerCase());
  const geoProvider = typeof options.geoProvider === "function" ? options.geoProvider : null;
  const log = typeof options.log === "function" ? options.log : () => {};
  const limiter = createRateLimiter({
    limit: options.rateLimit?.limit ?? DEFAULT_LIMIT,
    windowMs: options.rateLimit?.windowMs ?? DEFAULT_WINDOW_MS,
    now: nowMs,
  });
  const apps = new Map();
  const keyOwners = new Map();
  for (const raw of options.apps || []) {
    const app = normalizeApp(raw, rules);
    const owner = keyOwners.get(app.apiKeySha256);
    if (owner) throw new Error(`app ${app.id}: apiKeySha256 is already used by app ${owner} (each app needs its own key because the key identifies the app)`);
    keyOwners.set(app.apiKeySha256, app.id);
    apps.set(app.id, app);
  }
  if (!store.state.meta.pepper) {
    store.state.meta.pepper = options.pepper || crypto.randomBytes(32).toString("hex");
    store.persist();
  }
  const pepper = options.pepper || store.state.meta.pepper;
  const consoleCfg = normalizeConsole(options.console, apps);
  const consoleCache = new Map();
  const consoleUnavailable = () =>
    new HttpError(503, "console_unavailable", "API key verification is temporarily unavailable", {}, { "Retry-After": "2" });

  const notifier =
    options.notifier ||
    (async (message) => {
      const deliveryId = newId("dl");
      store.state.outbox.push({
        id: deliveryId,
        kind: message.kind,
        appName: message.appName,
        contactType: message.contactType,
        toMasked: maskContact(message.contactType, message.contact),
        code: message.code,
        createdAt: now().toISOString(),
      });
      store.persist();
      return { deliveryId };
    });

  const iso = (ms) => new Date(ms).toISOString();
  const days = (n) => n * 24 * 60 * 60 * 1000;

  function isoToMs(value) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : 0;
  }

  function getApp(appId) {
    if (typeof appId !== "string") throw new HttpError(400, "validation_error", "appId is required");
    const app = apps.get(appId);
    if (!app) throw new HttpError(404, "unknown_app", "Unknown application");
    return app;
  }

  function checkPolicy(app, policyVersion) {
    if (String(policyVersion ?? "") !== app.policy.version) {
      throw new HttpError(409, "policy_version_mismatch", "The policy version does not match the current policy");
    }
  }

  function publicDecision(d) {
    return {
      outcome: d.outcome,
      age: d.age,
      adultAge: d.adultAge,
      comparison: d.comparison,
      ageByNationality: d.ageByNationality,
      ageByLocation: d.ageByLocation,
      nationality: d.nationality,
      locationCountry: d.locationCountry,
      locationKnown: d.locationKnown,
      ruleIds: d.ruleIds,
      consentRequirement: d.consentRequirement,
      rulesVersion: d.rulesVersion,
      rulesDigest: d.rulesDigest,
    };
  }

  function auditHistory(record, event, detail) {
    record.history.push({ at: now().toISOString(), event, ...(detail ? { detail } : {}) });
  }

  function sendToSubject(app, consent, code, challengeId) {
    return notifier({
      kind: "subject",
      appId: app.id,
      appName: app.name || app.id,
      contactType: consent.contactType,
      contact: consent.contact,
      code,
      challengeId,
      consentId: consent.id,
      expiresInMinutes: OTP_TTL_MS / 60_000,
      now: now().toISOString(),
    });
  }

  function createChallenge({ app, kind, consentId, contactType, contact }) {
    const id = newId("ch");
    const t = nowMs();
    const challenge = {
      id,
      appId: app.id,
      kind,
      consentId: consentId || null,
      contactType,
      contact,
      codeHash: "",
      createdAt: iso(t),
      expiresAt: t + OTP_TTL_MS,
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      sends: 1,
      lastSentAt: t,
      consumedAt: null,
      deliveryId: null,
      keepUntil: t + days(14),
    };
    return { challenge, t };
  }

  async function issueCode(challenge, app, consentId) {
    const code = newOtp();
    challenge.codeHash = hashCode(pepper, challenge.id, code);
    const message = {
      kind: challenge.kind,
      appId: app.id,
      appName: app.name || app.id,
      contactType: challenge.contactType,
      contact: challenge.contact,
      code,
      challengeId: challenge.id,
      consentId,
      expiresInMinutes: OTP_TTL_MS / 60_000,
      guardian: challenge.kind === "guardian" ? guardianMessageContext(app, consentId) : undefined,
      now: now().toISOString(),
    };
    const { deliveryId } = await notifier(message);
    challenge.deliveryId = deliveryId;
    store.state.challenges[challenge.id] = challenge;
    store.persist();
    return deliveryId;
  }

  function guardianMessageContext(app, consentId) {
    const r = store.state.consents[consentId];
    return {
      childNationality: r?.nationality ?? null,
      policyVersion: r?.policy?.version ?? app.policy.version,
      textId: r?.policy?.textId ?? app.policy.textId,
      textSha256: r?.policy?.sha256 ?? app.policy.sha256,
    };
  }

  function loadChallenge(challengeId, appId, kind) {
    if (typeof challengeId !== "string") throw new HttpError(400, "validation_error", "challengeId is required");
    const c = store.state.challenges[challengeId];
    if (!c || c.appId !== appId || c.kind !== kind) throw new HttpError(404, "challenge_not_found", "No such verification challenge");
    return c;
  }

  function verifyCode(challenge, code) {
    const t = nowMs();
    if (challenge.consumedAt) throw new HttpError(409, "challenge_used", "This code has already been used");
    if (t >= challenge.expiresAt) throw new HttpError(410, "challenge_expired", "This code has expired; request a new one");
    if (challenge.attempts >= challenge.maxAttempts) throw new HttpError(423, "challenge_locked", "Too many wrong codes; request a new one");
    if (typeof code !== "string" || !/^\d{6}$/.test(code.trim())) {
      challenge.attempts += 1;
      store.persist();
      throw new HttpError(400, "invalid_code", "Enter the 6-digit code", { attemptsRemaining: Math.max(0, challenge.maxAttempts - challenge.attempts) });
    }
    const candidate = hashCode(pepper, challenge.id, code.trim());
    if (!safeEqualHex(candidate, challenge.codeHash)) {
      challenge.attempts += 1;
      store.persist();
      if (challenge.attempts >= challenge.maxAttempts) {
        throw new HttpError(423, "challenge_locked", "Too many wrong codes; request a new one", { attemptsRemaining: 0 });
      }
      throw new HttpError(400, "invalid_code", "That code is not right", { attemptsRemaining: challenge.maxAttempts - challenge.attempts });
    }
    challenge.consumedAt = t;
    store.persist();
  }

  function currentStatus(record) {
    if ((record.status === "approved" || record.status === "guardian_pending") && isoToMs(record.expiresAt) <= nowMs()) {
      return "expired";
    }
    return record.status;
  }

  function consentView(record) {
    const { subjectTokenHash, ...rest } = record;
    return { ...rest, status: currentStatus(record) };
  }

  function tokenMatches(record, token) {
    return typeof token === "string" && safeEqualHex(sha256Hex(token), record.subjectTokenHash);
  }

  function loadConsent(consentId, appId) {
    if (typeof consentId !== "string") throw new HttpError(400, "validation_error", "consentId is required");
    const r = store.state.consents[consentId];
    if (!r || r.appId !== appId) throw new HttpError(404, "not_found", "No such consent");
    return r;
  }

  function subjectActor(appId, subjectToken, consentId) {
    const r = loadConsent(consentId, appId);
    if (!tokenMatches(r, subjectToken)) throw new HttpError(401, "unauthorized", "Invalid subject token");
    return r;
  }

  async function resolveLocation(req) {
    if (demoMode) {
      const cookies = parseCookies(req.headers.cookie);
      const demo = typeof cookies.ps_demo_country === "string" ? cookies.ps_demo_country.trim().toUpperCase() : "";
      if (COUNTRY_RE.test(demo)) return { country: demo, source: "demo-cookie" };
    }
    for (const h of geoHeaders) {
      const v = req.headers[h];
      if (typeof v === "string") {
        const code = v.trim().toUpperCase();
        if (COUNTRY_RE.test(code) && code !== "XX" && code !== "T1") return { country: code, source: `header:${h}` };
      }
    }
    if (geoProvider) {
      try {
        const raw = await geoProvider(clientIp(req, trustProxy));
        const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
        if (COUNTRY_RE.test(code)) return { country: code, source: "provider" };
      } catch {
        // A failed lookup is an unknown location; the default age of 18 applies.
      }
    }
    return { country: null, source: "unknown" };
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > BODY_LIMIT) {
          reject(new HttpError(413, "body_too_large", "Request body is too large"));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        if (size === 0) return resolve({});
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (!isPlainObject(parsed)) return reject(new HttpError(400, "invalid_json", "Body must be a JSON object"));
          resolve(parsed);
        } catch {
          reject(new HttpError(400, "invalid_json", "Body must be valid JSON"));
        }
      });
      req.on("error", () => reject(new HttpError(400, "invalid_request", "Could not read the request")));
    });
  }

  function json(res, status, body, headers = {}) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    });
    res.end(payload);
  }

  function corsHeadersFor(origin, app) {
    if (!origin) return {};
    if (app && app.allowedOrigins.includes(origin)) {
      return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "content-type, authorization, x-api-key",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      };
    }
    return {};
  }

  function originAllowedByAny(origin) {
    for (const app of apps.values()) if (app.allowedOrigins.includes(origin)) return true;
    return false;
  }

  function requireOriginForApp(req, app) {
    const origin = req.headers.origin;
    if (!origin) return {};
    if (!app.allowedOrigins.includes(origin)) {
      throw new HttpError(403, "origin_not_allowed", "This origin is not allowed for the application");
    }
    return corsHeadersFor(origin, app);
  }

  function hostKey(req) {
    const auth = req.headers.authorization;
    if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
    const x = req.headers["x-api-key"];
    return typeof x === "string" ? x.trim() : "";
  }

  async function authenticateHost(req) {
    const key = hostKey(req);
    if (!key) return null;
    const hash = sha256Hex(key);
    for (const app of apps.values()) {
      if (safeEqualHex(hash, app.apiKeySha256)) return app;
    }
    if (!consoleCfg || !CONSOLE_KEY_RE.test(key)) return null;
    return verifyWithConsole(hash, key);
  }

  // A key issued in the customer admin console (ps_dev_… / ps_live_…) is checked
  // against POST {console.url}/api/api-keys/verify. The outcome is cached per key
  // hash for console.cacheSeconds so every host call does not hit the console and
  // a revoked key is refused within that window.
  async function verifyWithConsole(hash, key) {
    const t = nowMs();
    const hit = consoleCache.get(hash);
    if (hit && hit.until > t) return hit.app;

    let res;
    try {
      res = await fetch(`${consoleCfg.url}/api/api-keys/verify`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, accept: "application/json" },
        signal: AbortSignal.timeout(consoleCfg.timeoutMs),
      });
    } catch (err) {
      log("console", { outcome: "unavailable", reason: err?.name || "error" });
      throw consoleUnavailable();
    }
    if (res.status === 401 || res.status === 403) {
      rememberConsole(hash, null, t);
      log("console", { outcome: "rejected" });
      return null;
    }
    if (!res.ok) {
      log("console", { outcome: "unavailable", status: res.status });
      throw consoleUnavailable();
    }
    let body = null;
    try {
      body = await res.json();
    } catch {}
    if (!body || body.valid !== true) {
      rememberConsole(hash, null, t);
      log("console", { outcome: "rejected" });
      return null;
    }
    const app = apps.get(consoleCfg.appId);
    rememberConsole(hash, app, t);
    log("console", { outcome: "valid", appId: app.id, environment: body.environment });
    return app;
  }

  function rememberConsole(hash, app, t) {
    if (consoleCfg.cacheMs <= 0) return;
    if (!consoleCache.has(hash) && consoleCache.size >= CONSOLE_CACHE_MAX) {
      for (const [h, entry] of consoleCache) if (entry.until <= t) consoleCache.delete(h);
      if (consoleCache.size >= CONSOLE_CACHE_MAX) consoleCache.delete(consoleCache.keys().next().value);
    }
    consoleCache.set(hash, { until: t + consoleCfg.cacheMs, app });
  }

  // ---- route handlers -----------------------------------------------------

  async function routeV1(req, res, url, rateHeaders) {
    const method = req.method || "GET";
    const path = url.pathname;
    const origin = req.headers.origin;

    if (method === "OPTIONS") {
      if (origin && originAllowedByAny(origin)) {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "content-type, authorization, x-api-key",
          "Access-Control-Max-Age": "600",
          Vary: "Origin",
        });
        res.end();
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    // ---- host endpoints (API key, no browser CORS) ----
    const consentPath = path.match(/^\/v1\/consents\/([A-Za-z0-9_\-]{6,80})(?:\/(withdraw|delete))?$/);
    if (path === "/v1/consents" || consentPath) {
      const app = await authenticateHost(req);
      if (!app) throw new HttpError(401, "unauthorized", "A valid API key is required");
      if (path === "/v1/consents") {
        if (method === "GET") {
          const items = Object.values(store.state.consents)
            .filter((r) => r.appId === app.id)
            .map((r) => ({
              id: r.id,
              status: currentStatus(r),
              policyVersion: r.policy.version,
              subject: { contactType: r.subject.contactType, contact: r.subject.contact },
              nationality: r.nationality,
              locationCountry: r.locationCountry,
              birth: r.birth,
              guardian: r.guardian ? { contactType: r.guardian.contactType, contact: r.guardian.contact, verifiedAt: r.guardian.verifiedAt } : null,
              createdAt: r.createdAt,
              decidedAt: r.decidedAt,
              withdrawnAt: r.withdrawnAt,
              expiresAt: r.expiresAt,
            }))
            .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
          return json(res, 200, { consents: items }, rateHeaders);
        }
        throw new HttpError(405, "method_not_allowed", "Use GET");
      }
      const id = consentPath[1];
      const action = consentPath[2];
      if (method === "GET" && !action) {
        const record = loadConsent(id, app.id);
        return json(res, 200, { consent: consentView(record) }, rateHeaders);
      }
      if (method === "DELETE" && !action) {
        const record = loadConsent(id, app.id);
        delete store.state.consents[record.id];
        store.persist();
        return json(res, 200, { deleted: true, id: record.id }, rateHeaders);
      }
      if (method === "POST" && action === "withdraw") {
        const record = loadConsent(id, app.id);
        const status = currentStatus(record);
        if (status === "refused") throw new HttpError(409, "conflict", "A refused consent cannot be withdrawn");
        if (status !== "withdrawn") {
          record.status = "withdrawn";
          record.withdrawnAt = now().toISOString();
          record.expiresAt = iso(nowMs() + days(SHORT_RETENTION_DAYS));
          auditHistory(record, "consent.withdrawn", { by: "host" });
          store.persist();
        }
        return json(res, 200, { status: "withdrawn", id: record.id, withdrawnAt: record.withdrawnAt }, rateHeaders);
      }
      if (method === "POST" && action === "delete") {
        const record = loadConsent(id, app.id);
        delete store.state.consents[record.id];
        store.persist();
        return json(res, 200, { deleted: true, id: record.id }, rateHeaders);
      }
      throw new HttpError(405, "method_not_allowed", "Method not allowed");
    }

    if (!BROWSER_PATHS.has(path)) throw new HttpError(404, "not_found", "No such endpoint");
    const keyApp = await authenticateHost(req);
    if (!keyApp) throw new HttpError(401, "unauthorized", "A valid API key is required");
    if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST");
    const body = await readBody(req);
    const app = getApp(body.appId);
    if (app.id !== keyApp.id) throw new HttpError(403, "app_mismatch", "The API key does not belong to this app");
    const cors = requireOriginForApp(req, app);
    const outHeaders = { ...rateHeaders, ...cors };

    // ---- start: send the subject's one-time code ----
    if (path === "/v1/signup/start") {
      checkPolicy(app, body.policyVersion);
      const contact = normalizeContact(body.contact);
      if (!contact) throw new HttpError(400, "validation_error", "Enter a valid email address or phone number", { field: "contact" });
      const { challenge } = createChallenge({
        app,
        kind: "subject",
        consentId: newId("cs", 16),
        contactType: contact.type,
        contact: contact.value,
      });
      const deliveryId = await issueCode(challenge, app, challenge.consentId);
      return json(
        res,
        202,
        {
          challengeId: challenge.id,
          deliveryId,
          channel: contact.type,
          expiresAt: iso(challenge.expiresAt),
          resendAfterSeconds: RESEND_COOLDOWN_MS / 1000,
          appName: app.name || app.id,
        },
        outHeaders
      );
    }

    if (path === "/v1/signup/resend") {
      const challenge = loadChallenge(body.challengeId, app.id, "subject");
      if (challenge.consumedAt) throw new HttpError(409, "challenge_used", "This code has already been used");
      if (nowMs() >= challenge.expiresAt) throw new HttpError(410, "challenge_expired", "This code has expired; start again");
      const waitMs = challenge.lastSentAt + RESEND_COOLDOWN_MS - nowMs();
      if (waitMs > 0) {
        throw new HttpError(429, "resend_too_soon", "Wait before asking for another code", { retryAfterSeconds: Math.ceil(waitMs / 1000) }, { "Retry-After": String(Math.ceil(waitMs / 1000)) });
      }
      if (challenge.sends >= MAX_SENDS) throw new HttpError(429, "resend_limit", "Too many codes sent; start again");
      challenge.sends += 1;
      challenge.lastSentAt = nowMs();
      challenge.expiresAt = nowMs() + OTP_TTL_MS;
      const deliveryId = await issueCode(challenge, app, challenge.consentId);
      return json(
        res,
        202,
        {
          challengeId: challenge.id,
          deliveryId,
          channel: challenge.contactType,
          expiresAt: iso(challenge.expiresAt),
          resendAfterSeconds: RESEND_COOLDOWN_MS / 1000,
        },
        outHeaders
      );
    }

    // ---- verify: contact code + nationality + birth month/year ----
    if (path === "/v1/signup/verify") {
      const challenge = loadChallenge(body.challengeId, app.id, "subject");
      if (!challenge.consentId) throw new HttpError(409, "conflict", "Start the sign-up again");
      if (store.state.consents[challenge.consentId]) throw new HttpError(409, "challenge_used", "This verification was already completed");

      const nationality = typeof body.nationality === "string" ? body.nationality.trim().toUpperCase() : "";
      if (!/^[A-Z]{2}$/.test(nationality)) throw new HttpError(400, "validation_error", "Select a nationality", { field: "nationality" });
      if (!isKnownCountry(nationality)) throw new HttpError(400, "validation_error", "Unknown nationality code", { field: "nationality" });
      const birth = { month: Number(body.birth?.month), year: Number(body.birth?.year) };
      if (!Number.isInteger(birth.month) || birth.month < 1 || birth.month > 12) throw new HttpError(400, "validation_error", "Select a birth month", { field: "birth" });
      if (!Number.isInteger(birth.year) || birth.year < 1900 || birth.year > now().getUTCFullYear()) throw new HttpError(400, "validation_error", "Select a birth year", { field: "birth" });

      verifyCode(challenge, body.code);
      challenge.consumedAt = nowMs();
      const location = await resolveLocation(req);
      let decision;
      try {
        decision = evaluateAge(rules, {
          birth,
          nationality,
          locationCountry: location.country,
          now: now(),
          comparison: app.comparison,
        });
      } catch (e) {
        throw new HttpError(400, "validation_error", e.message || "Invalid birth date", { field: "birth" });
      }

      const contact = { type: challenge.contactType, value: challenge.contact };
      const t = now().toISOString();
      const subjectToken = newToken();
      const consentId = challenge.consentId;
      const approved = decision.outcome === "adult";
      const record = {
        id: consentId,
        appId: app.id,
        status: approved ? "approved" : "guardian_pending",
        policy: { ...app.policy },
        subject: { contactType: contact.type, contact: contact.value, verifiedAt: t },
        nationality: decision.nationality,
        locationCountry: decision.locationCountry,
        locationSource: location.source,
        locationKnown: decision.locationKnown,
        birth,
        decision,
        guardian: null,
        verification: approved ? { method: `${contact.type}_otp`, at: t } : null,
        createdAt: t,
        updatedAt: t,
        decidedAt: approved ? t : null,
        withdrawnAt: null,
        expiresAt: iso(nowMs() + days(approved ? app.retentionDays : PENDING_TTL_DAYS)),
        subjectTokenHash: sha256Hex(subjectToken),
        history: [
          { at: t, event: "subject.verified", detail: { contactType: contact.type, method: `${contact.type}_otp` } },
          { at: t, event: approved ? "consent.approved" : "guardian.required", detail: { age: decision.age, adultAge: decision.adultAge, rulesVersion: decision.rulesVersion } },
        ],
      };
      store.state.consents[consentId] = record;
      store.persist();

      return json(
        res,
        200,
        {
          status: approved ? "approved" : "guardian_required",
          consentId,
          subjectToken,
          decision: publicDecision(decision),
        },
        outHeaders
      );
    }

    // ---- guardian: send the guardian's one-time code ----
    if (path === "/v1/signup/guardian/challenge") {
      const record = subjectActor(app.id, body.subjectToken, body.consentId);
      if (record.status !== "guardian_pending") throw new HttpError(409, "conflict", "This sign-up is not waiting for a guardian");
      if (isoToMs(record.expiresAt) <= nowMs()) throw new HttpError(410, "consent_expired", "This sign-up has expired");
      const guardian = normalizeContact(body.guardian);
      if (!guardian) throw new HttpError(400, "validation_error", "Enter the parent or guardian's email address or phone number", { field: "guardian" });
      if (guardian.type === record.subject.contactType && guardian.value === record.subject.contact) {
        throw new HttpError(400, "guardian_contact_invalid", "The guardian's contact must be different from the child's", { field: "guardian" });
      }
      const last = record.guardian?.lastSentAt ? Date.parse(record.guardian.lastSentAt) : 0;
      const waitMs = last + RESEND_COOLDOWN_MS - nowMs();
      if (waitMs > 0) {
        throw new HttpError(429, "resend_too_soon", "Wait before sending another code", { retryAfterSeconds: Math.ceil(waitMs / 1000) }, { "Retry-After": String(Math.ceil(waitMs / 1000)) });
      }
      if ((record.guardian?.sends || 0) >= MAX_SENDS) throw new HttpError(429, "resend_limit", "Too many guardian codes sent");
      const { challenge } = createChallenge({ app, kind: "guardian", consentId: record.id, contactType: guardian.type, contact: guardian.value });
      record.guardian = {
        contactType: guardian.type,
        contact: guardian.value,
        challengedAt: now().toISOString(),
        lastSentAt: now().toISOString(),
        sends: (record.guardian?.sends || 0) + 1,
        verifiedAt: null,
        declinedAt: null,
      };
      auditHistory(record, "guardian.challenged", { contactType: guardian.type });
      const deliveryId = await issueCode(challenge, app, record.id);
      record.updatedAt = now().toISOString();
      store.persist();
      return json(
        res,
        202,
        {
          challengeId: challenge.id,
          deliveryId,
          channel: guardian.type,
          guardianMasked: maskContact(guardian.type, guardian.value),
          expiresAt: iso(challenge.expiresAt),
        },
        outHeaders
      );
    }

    // ---- guardian decision: approve with the code, or decline ----
    if (path === "/v1/signup/guardian/decision") {
      const record = loadConsent(body.consentId, app.id);
      if (record.status !== "guardian_pending") throw new HttpError(409, "conflict", "This sign-up is not waiting for a guardian");
      if (isoToMs(record.expiresAt) <= nowMs()) throw new HttpError(410, "consent_expired", "This sign-up has expired");
      const approve = body.approve;
      if (typeof approve !== "boolean") throw new HttpError(400, "validation_error", "approve must be true or false");
      const challenge = loadChallenge(body.challengeId, app.id, "guardian");
      if (challenge.consentId !== record.id) throw new HttpError(404, "challenge_not_found", "No such verification challenge");

      if (!approve) {
        challenge.consumedAt = nowMs();
        record.status = "refused";
        record.decidedAt = now().toISOString();
        record.updatedAt = record.decidedAt;
        record.expiresAt = iso(nowMs() + days(SHORT_RETENTION_DAYS));
        record.guardian.declinedAt = record.decidedAt;
        auditHistory(record, "guardian.declined");
        auditHistory(record, "consent.refused", { reason: "guardian_declined" });
        store.persist();
        return json(res, 200, { status: "refused", consentId: record.id, reason: "guardian_declined" }, outHeaders);
      }

      verifyCode(challenge, body.code);
      challenge.consumedAt = nowMs();
      const t = now().toISOString();
      if (record.guardian) record.guardian.verifiedAt = t;
      record.status = "approved";
      record.decidedAt = t;
      record.updatedAt = t;
      record.verification = { method: `guardian_${record.guardian.contactType}_otp`, at: t };
      record.expiresAt = iso(nowMs() + days(app.retentionDays));
      auditHistory(record, "guardian.approved", { method: record.verification.method });
      auditHistory(record, "consent.approved", { age: record.decision.age, adultAge: record.decision.adultAge, rulesVersion: record.decision.rulesVersion });
      store.persist();
      return json(
        res,
        200,
        {
          status: "approved",
          consentId: record.id,
          decision: publicDecision(record.decision),
          verification: record.verification,
          expiresAt: record.expiresAt,
        },
        outHeaders
      );
    }

    // ---- status: the component checks its own sign-up ----
    if (path === "/v1/signup/status") {
      const record = subjectActor(app.id, body.subjectToken, body.consentId);
      return json(
        res,
        200,
        {
          status: currentStatus(record),
          consentId: record.id,
          decidedAt: record.decidedAt,
          reason: record.status === "refused" ? "guardian_declined" : undefined,
          decision: publicDecision(record.decision),
        },
        outHeaders
      );
    }

    // ---- withdrawal by the person (subject token) ----
    if (path === "/v1/consent/withdraw") {
      const record = subjectActor(app.id, body.subjectToken, body.consentId);
      const status = currentStatus(record);
      if (status === "refused") throw new HttpError(409, "conflict", "A refused consent cannot be withdrawn");
      if (status !== "withdrawn") {
        record.status = "withdrawn";
        record.withdrawnAt = now().toISOString();
        record.updatedAt = record.withdrawnAt;
        record.expiresAt = iso(nowMs() + days(SHORT_RETENTION_DAYS));
        auditHistory(record, "consent.withdrawn", { by: "subject" });
        store.persist();
      }
      return json(res, 200, { status: "withdrawn", consentId: record.id, withdrawnAt: record.withdrawnAt }, outHeaders);
    }

    throw new HttpError(404, "not_found", "No such endpoint");
  }

  function isKnownCountry(code) {
    // ISO alpha-2 codes: every code in the table plus the standard country list
    // accepted by the component. The list ships beside the rules.
    if (!isKnownCountry._set) {
      const file = new URL("../data/countries.v1.json", import.meta.url);
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      isKnownCountry._set = new Set(data.countries.map((c) => c.code));
    }
    return isKnownCountry._set.has(code);
  }

  // ---- demo / conformance hooks (off unless explicitly enabled) -----------

  function handleDemo(req, res, url) {
    const method = req.method || "GET";
    if (url.pathname === "/__demo/mailbox" && method === "GET") {
      const items = store.state.outbox.slice(-20).reverse();
      return json(res, 200, { messages: items });
    }
    if (url.pathname === "/__demo/host-check" && method === "POST") {
      return readBody(req).then((body) => {
        const demoApp = apps.get(body.appId) || [...apps.values()].find((a) => a.allowedOrigins.length);
        const record = store.state.consents[body.consentId];
        if (!demoApp || !record || record.appId !== demoApp.id) throw new HttpError(404, "not_found", "No such consent");
        // Stands in for the host's own backend calling GET /v1/consents/:id with its API key.
        return json(res, 200, {
          via: "host backend (API key held server-side, never sent to the browser)",
          status: currentStatus(record),
          consentId: record.id,
          policyVersion: record.policy.version,
          decidedAt: record.decidedAt,
          verification: record.verification,
          decision: publicDecision(record.decision),
        });
      });
    }
    throw new HttpError(404, "not_found", "No such demo endpoint");
  }

  function handleConformance(req, res, url) {
    const method = req.method || "GET";
    if (url.pathname === "/__conformance/mailbox" && method === "POST") {
      return readBody(req).then((body) => {
        const c = store.state.challenges[body.challengeId];
        if (!c) throw new HttpError(404, "not_found", "No such challenge");
        // Recover the code from the outbox entry for this challenge's delivery.
        const msg = [...store.state.outbox].reverse().find((m) => m.id === c.deliveryId);
        if (!msg) throw new HttpError(404, "not_found", "No code delivered");
        return json(res, 200, { challengeId: c.id, code: msg.code });
      });
    }
    if (url.pathname === "/__conformance/reset" && method === "POST") {
      limiter.reset();
      return json(res, 200, { ok: true });
    }
    throw new HttpError(404, "not_found", "No such conformance endpoint");
  }

  // ---- top-level handler ---------------------------------------------------

  async function handle(req, res) {
    const started = Date.now();
    let status = 500;
    try {
      store.sweep(nowMs());
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname === "/healthz") {
        status = 200;
        return json(res, 200, {
          ok: true,
          service: "pshield-signup",
          version: SERVICE_VERSION,
          rulesVersion: rules.version,
          rateLimit: { limit: limiter.limit, windowMs: limiter.windowMs },
        });
      }
      if (url.pathname.startsWith("/__demo/")) {
        if (!demoMode) throw new HttpError(404, "not_found", "Not found");
        status = 200;
        return await handleDemo(req, res, url);
      }
      if (url.pathname.startsWith("/__conformance/")) {
        if (!conformanceMode) throw new HttpError(404, "not_found", "Not found");
        status = 200;
        return await handleConformance(req, res, url);
      }
      if (url.pathname === API_PREFIX || url.pathname.startsWith(API_PREFIX + "/")) {
        const isPreflight = req.method === "OPTIONS";
        const ip = clientIp(req, trustProxy);
        let rl = null;
        if (!isPreflight) {
          rl = limiter.check(ip);
          if (!rl.allowed) {
            status = 429;
            return json(
              res,
              429,
              { error: "rate_limited", message: "Too many requests. Wait and try again.", retryAfterSeconds: rl.retryAfterSeconds },
              {
                "Retry-After": String(rl.retryAfterSeconds),
                "RateLimit-Limit": String(rl.limit),
                "RateLimit-Remaining": "0",
                "RateLimit-Reset": String(rl.retryAfterSeconds),
              }
            );
          }
        }
        const rateHeaders = rl
          ? {
              "RateLimit-Limit": String(rl.limit),
              "RateLimit-Remaining": String(rl.remaining),
              "RateLimit-Reset": String(Math.max(1, Math.ceil((rl.resetAt - nowMs()) / 1000))),
            }
          : {};
        await routeV1(req, res, url, rateHeaders);
        status = res.statusCode;
        return;
      }
      throw new HttpError(404, "not_found", "Not found");
    } catch (err) {
      if (err instanceof HttpError) {
        status = err.status;
        const headers = { ...(err.headers || {}) };
        const origin = req.headers?.origin;
        if (origin && originAllowedByAny(origin) && !headers["Access-Control-Allow-Origin"]) {
          headers["Access-Control-Allow-Origin"] = origin;
          headers.Vary = "Origin";
        }
        if (!res.headersSent) {
          json(res, err.status, { error: err.code, message: err.message, ...err.extra }, headers);
        }
      } else {
        status = 500;
        log("error", { message: err?.message });
        if (!res.headersSent) json(res, 500, { error: "internal_error", message: "Something went wrong" });
      }
    } finally {
      log("request", { method: req.method, path: (req.url || "").split("?")[0], status, ms: Date.now() - started });
    }
  }

  return {
    handle,
    rules,
    store,
    limiter,
    apps,
    console: consoleCfg,
    now,
    sweep: () => store.sweep(nowMs()),
  };
}

export function startService(options = {}) {
  const service = createService(options);
  const server = http.createServer((req, res) => {
    service.handle(req, res);
  });
  const port = options.port ?? 8787;
  const host = options.host ?? "127.0.0.1";
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const base = `http://${host}:${addr.port}`;
      resolve({ service, server, port: addr.port, url: base, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
