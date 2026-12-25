#!/usr/bin/env node
// Operator CLI for the Privacy Shield sign-up service.
//
//   node server/admin.mjs create-app  --apps apps.json --id spread --name "Spread" \
//        --origins https://spread.example,http://localhost:3000 \
//        --policy-file policy.txt --policy-version 1 [--comparison strictest] [--retention-days 365]
//   node server/admin.mjs set-policy  --apps apps.json --id spread --policy-file policy.txt --policy-version 2
//   node server/admin.mjs list-apps   --apps apps.json
//   node server/admin.mjs show-consent --store store.json --id cs_...
//   node server/admin.mjs sweep       --store store.json
//
// Only the SHA-256 of an API key is written to apps.json. create-app prints the
// key once; store it in the host app's secret manager, never in the browser.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { parseArgs } from "node:util";
import { sha256Hex } from "./tokens.mjs";
import { createStore } from "./store.mjs";

const [command, ...rest] = process.argv.slice(2);
const { values: args } = parseArgs({
  args: rest,
  options: {
    apps: { type: "string" },
    store: { type: "string" },
    id: { type: "string" },
    name: { type: "string" },
    origins: { type: "string" },
    "policy-file": { type: "string" },
    "policy-version": { type: "string" },
    comparison: { type: "string" },
    "retention-days": { type: "string" },
  },
  allowPositionals: false,
});

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function need(name) {
  const v = args[name];
  if (v === undefined || v === "") fail(`--${name} is required`);
  return v;
}

function readApps(file) {
  if (!fs.existsSync(file)) return { apps: [] };
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(parsed.apps)) fail(`${file} has no apps array`);
  return parsed;
}

function writeApps(file, data) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const COMPARISONS = ["strictest", "nationality", "location"];

if (command === "create-app") {
  const file = need("apps");
  const id = need("id");
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(id)) fail("--id must be lowercase letters, digits and dashes");
  const name = need("name");
  const origins = need("origins").split(",").map((s) => s.trim()).filter(Boolean);
  if (!origins.length || origins.some((o) => !/^https?:\/\/[^/]+$/.test(o))) fail("--origins must be a comma-separated list of origins like https://app.example");
  const policyText = fs.readFileSync(need("policy-file"), "utf8").trim();
  if (policyText.length < 20) fail("--policy-file must contain the policy text the user agrees to");
  const policyVersion = need("policy-version");
  const comparison = args.comparison || "strictest";
  if (!COMPARISONS.includes(comparison)) fail(`--comparison must be one of ${COMPARISONS.join(", ")}`);
  const retentionDays = args["retention-days"] ? Number(args["retention-days"]) : 365;
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) fail("--retention-days must be 1..3650");

  const data = readApps(file);
  if (data.apps.some((a) => a.id === id)) fail(`app ${id} already exists in ${file}`);
  const apiKey = `ps_live_${crypto.randomBytes(24).toString("base64url")}`;
  data.apps.push({
    id,
    name,
    allowedOrigins: origins,
    comparison,
    retentionDays,
    policy: { version: policyVersion, textId: `${id}-policy-v${policyVersion}`, text: policyText },
    apiKeySha256: sha256Hex(apiKey),
  });
  writeApps(file, data);
  console.log(`Created app "${id}" in ${file}.`);
  console.log("API key (shown once, stored as a hash only — put it in the host app's server-side secret store):");
  console.log(apiKey);
  console.log(`Host calls: curl -H "Authorization: Bearer $PSHIELD_API_KEY" ${"<service>"}/v1/consents/<consentId>`);
} else if (command === "set-policy") {
  const file = need("apps");
  const id = need("id");
  const data = readApps(file);
  const app = data.apps.find((a) => a.id === id);
  if (!app) fail(`no app ${id} in ${file}`);
  const policyText = fs.readFileSync(need("policy-file"), "utf8").trim();
  if (policyText.length < 20) fail("--policy-file must contain the policy text");
  const policyVersion = need("policy-version");
  if (policyVersion === app.policy.version) fail("--policy-version must differ from the current version so old consents keep the text they agreed to");
  app.policy = { version: policyVersion, textId: `${id}-policy-v${policyVersion}`, text: policyText };
  writeApps(file, data);
  console.log(`Updated policy for "${id}" to version ${policyVersion} (sha256 ${sha256Hex(policyText).slice(0, 12)}…).`);
  console.log("Existing consent records keep the text and hash they were created with. Update the component's policy-version attribute to match.");
} else if (command === "list-apps") {
  const data = readApps(need("apps"));
  for (const a of data.apps) {
    console.log(`${a.id}\t${a.name}\tpolicy v${a.policy?.version}\t${a.comparison || "strictest"}\t${a.retentionDays || 365}d\t${(a.allowedOrigins || []).join(",")}`);
  }
  console.log(`${data.apps.length} app(s)`);
} else if (command === "show-consent") {
  const store = createStore({ file: need("store") });
  const r = store.state.consents[need("id")];
  if (!r) fail("no such consent in the store");
  const { subjectTokenHash, ...safe } = r;
  console.log(JSON.stringify(safe, null, 2));
} else if (command === "sweep") {
  const file = need("store");
  const store = createStore({ file });
  const before = { consents: Object.keys(store.state.consents).length, challenges: Object.keys(store.state.challenges).length };
  store.sweep(Date.now());
  store.persist();
  const after = { consents: Object.keys(store.state.consents).length, challenges: Object.keys(store.state.challenges).length };
  console.log(`consents ${before.consents} -> ${after.consents}; challenges ${before.challenges} -> ${after.challenges}`);
} else {
  console.error("Usage: node server/admin.mjs <create-app|set-policy|list-apps|show-consent|sweep> [options]");
  process.exit(1);
}
