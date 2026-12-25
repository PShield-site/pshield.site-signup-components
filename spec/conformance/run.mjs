#!/usr/bin/env node
// Conformance runner for the Privacy Shield sign-up API.
//
//   node spec/conformance/run.mjs                 run age cases + flow cases against an in-process service
//   node spec/conformance/run.mjs --url http://127.0.0.1:8787 --api-key <conformance-app key> --api-key-location <conformance-location key>
//                                                 run flow cases against a running service started with PS_CONFORMANCE=1
//
// The JSON files age-cases.json and flows.json are language-neutral: they are
// the contract a generated thin client in any language is tested against.
// This runner is the reference implementation of that contract.

import crypto from "node:crypto";
import fs from "node:fs";
import { loadAgeRules, evaluateAge } from "../../rules/evaluate-age.mjs";
import { startService } from "../../server/service.mjs";
import { sha256Hex } from "../../server/tokens.mjs";

const HERE = new URL(".", import.meta.url);
const ageCases = JSON.parse(fs.readFileSync(new URL("./age-cases.json", HERE), "utf8"));
const flowSpec = JSON.parse(fs.readFileSync(new URL("./flows.json", HERE), "utf8"));
const rules = loadAgeRules();

const args = process.argv.slice(2);
const urlFlag = args.indexOf("--url");
const externalUrl = urlFlag >= 0 ? args[urlFlag + 1] : null;
const apiKeyFlag = args.indexOf("--api-key");
const externalApiKey = apiKeyFlag >= 0 ? args[apiKeyFlag + 1] : null;
const apiKeyLocFlag = args.indexOf("--api-key-location");
const externalApiKeyLocation = apiKeyLocFlag >= 0 ? args[apiKeyLocFlag + 1] : null;

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function getPath(obj, path) {
  let cur = obj;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object" || !(part in cur)) return { found: false, value: undefined };
    cur = cur[part];
  }
  return { found: true, value: cur };
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return false;
}

// Compare the `expect` map: every key in expect must equal the same path in actual.
function matchAgeExpect(actual, expect, prefix = "", problems = []) {
  for (const [k, want] of Object.entries(expect)) {
    const path = prefix ? `${prefix}.${k}` : k;
    const got = actual?.[k];
    if (isPlainObject(want)) matchAgeExpect(got || {}, want, path, problems);
    else if (!deepEqual(got, want)) problems.push(`${path}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
  return problems;
}

let failures = 0;
let passed = 0;

function report(ok, name, details = []) {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}`);
    for (const d of details) console.log(`         ${d}`);
  }
}

// ---- Part 1: age decision cases (pure rules, no HTTP) -----------------------

console.log("Age cases (spec/conformance/age-cases.json)");
for (const c of ageCases.cases) {
  let actual;
  try {
    actual = evaluateAge(rules, { ...c.input, now: new Date(c.now) });
  } catch (e) {
    report(false, c.name, [`threw: ${e.message}`]);
    continue;
  }
  const problems = matchAgeExpect(actual, c.expect);
  report(problems.length === 0, c.name, problems);
}

// ---- Part 2: HTTP flow cases ------------------------------------------------

const POLICY_TEXT = "I agree to the conformance app's Privacy Notice (version 1): my contact, nationality and birth month/year are used to decide whether guardian consent is required, and I can withdraw at any time.";

let base;
let close = async () => {};
let advanceClock = null;
let apiKey = externalApiKey || "";
let apiKeyLocation = externalApiKeyLocation || "";

if (externalUrl) {
  base = externalUrl.replace(/\/$/, "");
  if (!apiKey || !apiKeyLocation) {
    console.error("--url requires --api-key (conformance-app) and --api-key-location (conformance-location) and the service must run with PS_CONFORMANCE=1");
    process.exit(2);
  }
} else {
  apiKey = `ps_conf_${crypto.randomBytes(16).toString("base64url")}`;
  apiKeyLocation = `ps_conf_loc_${crypto.randomBytes(16).toString("base64url")}`;
  let nowMs = Date.parse("2026-12-25T10:00:00Z");
  const shared = {
    allowedOrigins: ["https://conformance.example"],
    retentionDays: 365,
  };
  const env = await startService({
    apps: [
      { ...shared, apiKeySha256: sha256Hex(apiKey), id: "conformance-app", name: "Conformance App", comparison: "strictest", policy: { version: "1", textId: "conformance-app-policy-v1", text: POLICY_TEXT } },
      { ...shared, apiKeySha256: sha256Hex(apiKeyLocation), id: "conformance-location", name: "Conformance Location App", comparison: "location", policy: { version: "1", textId: "conformance-location-policy-v1", text: POLICY_TEXT } },
    ],
    rules,
    now: () => new Date(nowMs),
    conformanceMode: true,
    geoHeaders: ["x-ps-country"],
    rateLimit: { limit: 1000, windowMs: 60_000 },
    port: 0,
    host: "127.0.0.1",
  });
  base = env.url;
  close = env.close;
  advanceClock = (ms) => {
    nowMs += ms;
  };
}

async function request(method, path, { body, headers } = {}) {
  const h = { ...headers };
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

class SkipCase extends Error {}

async function runFlowCase(c) {
  const responses = {};
  const problems = [];
  for (const step of c.steps) {
    const label = step.id || step.path;
    if (step.advanceMs !== undefined && !step.path) {
      if (!advanceClock) throw new SkipCase("contains a clock step (advanceMs); run in-process");
      advanceClock(step.advanceMs);
      continue;
    }
    const lookupStepValue = (stepId, dotted, whole, at) => {
      const prev = responses[stepId];
      if (!prev) throw new Error(`step ${at}: ${whole} refers to an unknown or later step`);
      const r = getPath(prev.body, dotted);
      if (!r.found) throw new Error(`step ${at}: ${whole} not found in response of ${stepId}`);
      return r.value;
    };
    const resolve = async (value) => {
      if (typeof value === "string") {
        if (value === "$env.apiKey") return apiKey;
        if (value === "$env.apiKeyLocation") return apiKeyLocation;
        let m = value.match(/^\$mailbox:([A-Za-z0-9_-]+)(#wrong)?$/);
        if (m) {
          const prev = responses[m[1]];
          if (!prev) throw new Error(`step ${label}: $mailbox:${m[1]} refers to an unknown or later step`);
          const chId = prev.body?.challengeId;
          const box = await request("POST", "/__conformance/mailbox", { body: { challengeId: chId }, headers: { origin: "https://conformance.example" } });
          if (box.status !== 200 || typeof box.body?.code !== "string") throw new Error(`step ${label}: conformance mailbox failed (${box.status})`);
          return m[2] ? String((Number(box.body.code) + 1) % 1_000_000).padStart(6, "0") : box.body.code;
        }
        // A string that is exactly one step placeholder keeps the value's type.
        m = value.match(/^\$([A-Za-z0-9_-]+)\.([A-Za-z0-9_.]+)$/);
        if (m) return lookupStepValue(m[1], m[2], value, label);
        // Otherwise substitute any placeholders embedded in the string.
        if (value.includes("$")) {
          return value.replace(/\$env\.apiKeyLocation/g, apiKeyLocation).replace(/\$env\.apiKey/g, apiKey).replace(/\$([A-Za-z0-9_-]+)\.([A-Za-z0-9_.]+)/g, (whole, stepId, p) => {
            const found = lookupStepValue(stepId, p, whole, label);
            return String(found);
          });
        }
        return value;
      }
      if (Array.isArray(value)) return Promise.all(value.map(resolve));
      if (isPlainObject(value)) {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = await resolve(v);
        return out;
      }
      return value;
    };

    const method = (step.method || "POST").toUpperCase();
    const headers = { origin: "https://conformance.example", ...(step.headers || {}) };
    for (const [k, v] of Object.entries(headers)) headers[k] = await resolve(v);
    const body = step.body === undefined ? undefined : await resolve(step.body);
    const path = await resolve(step.path);

    const res = await request(method, path, { body, headers });
    responses[step.id || step.path] = res;

    const exp = step.expect || {};
    const at = `[${label}]`;
    if (exp.status !== undefined && res.status !== exp.status) problems.push(`${at} status: expected ${exp.status}, got ${res.status} ${JSON.stringify(res.body)}`);
    if (exp.error !== undefined && res.body?.error !== exp.error) problems.push(`${at} error: expected ${exp.error}, got ${JSON.stringify(res.body?.error)}`);
    if (exp.json) {
      const expectedJson = await resolve(exp.json);
      for (const [jpath, want] of Object.entries(expectedJson)) {
        const r = getPath(res.body, jpath);
        if (!r.found) problems.push(`${at} json.${jpath}: missing in ${JSON.stringify(res.body)}`);
        // Objects in expectations are partial: every listed key must match; arrays and scalars are exact.
        else if (isPlainObject(want)) {
          const sub = matchAgeExpect(r.value || {}, want, `json.${jpath}`, []).map((x) => `${at} ${x}`);
          problems.push(...sub);
        } else if (!deepEqual(r.value, want)) problems.push(`${at} json.${jpath}: expected ${JSON.stringify(want)}, got ${JSON.stringify(r.value)}`);
      }
    }
    if (exp.nonEmpty) {
      for (const path of exp.nonEmpty) {
        const r = getPath(res.body, path);
        if (!r.found || r.value === null || r.value === "" || r.value === undefined) problems.push(`${at} ${path}: expected a non-empty value, got ${JSON.stringify(r.value)}`);
      }
    }
    if (exp.headers) {
      for (const [name, want] of Object.entries(exp.headers)) {
        const got = res.headers.get(name);
        if (want === "present" ? !got : got !== want) problems.push(`${at} header ${name}: expected ${want}, got ${JSON.stringify(got)}`);
      }
    }
    if (exp.absent) {
      const text = JSON.stringify(res.body ?? {});
      for (const needle of exp.absent) if (text.includes(needle)) problems.push(`${at} body must not contain ${JSON.stringify(needle)}`);
    }
  }
  return problems;
}

console.log(`\nFlow cases (spec/conformance/flows.json) against ${externalUrl ? externalUrl : "in-process service"}`);
try {
  for (const c of flowSpec.cases) {
    try {
      const problems = await runFlowCase(c);
      report(problems.length === 0, c.name, problems);
    } catch (e) {
      if (e instanceof SkipCase) {
        console.log(`  skip ${c.name} — ${e.message}`);
      } else {
        report(false, c.name, [e.message]);
      }
    }
  }
} finally {
  await close();
}

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
