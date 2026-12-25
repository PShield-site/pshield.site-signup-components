#!/usr/bin/env node
// Start the Privacy Shield sign-up service.
//
//   node server/server.mjs                 production-style API only
//   node server/server.mjs --demo          API + bundled demo page on / (local only)
//   node server/server.mjs --conformance   adds the conformance apps + OTP mailbox hook for spec/conformance/run.mjs
//
// Env: PORT (8787), HOST (127.0.0.1), PS_APPS (apps.json), PS_STORE (store.json),
// PS_TRUST_PROXY=1 (trust X-Forwarded-For and CDN geo headers), PS_DEMO=1,
// PS_CONFORMANCE=1 (same as --conformance), PS_FAKE_NOW (fixed clock, conformance only),
// PS_RATE_LIMIT (5), PS_RATE_WINDOW_MS (60000),
// PS_CONSOLE_URL / PS_CONSOLE_APP / PS_CONSOLE_CACHE_SECONDS (accept customer admin
// console API keys; also readable from the "console" block of apps.json).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createService, SERVICE_VERSION } from "./service.mjs";
import { demoApp, DEMO_API_KEY } from "./demo-app.mjs";
import { conformanceApps, CONFORMANCE_API_KEY } from "./demo-app.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "127.0.0.1";
const demo = args.has("--demo") || process.env.PS_DEMO === "1";
const conformance = args.has("--conformance") || process.env.PS_CONFORMANCE === "1";
const trustProxy = process.env.PS_TRUST_PROXY === "1";

let apps = [];
let consoleCfg = null;
if (process.env.PS_APPS) {
  const parsed = JSON.parse(fs.readFileSync(process.env.PS_APPS, "utf8"));
  apps = parsed.apps || [];
  if (parsed.console && typeof parsed.console === "object") consoleCfg = { ...parsed.console };
}
if (process.env.PS_CONSOLE_URL) consoleCfg = { ...(consoleCfg || {}), url: process.env.PS_CONSOLE_URL };
if (consoleCfg) {
  if (process.env.PS_CONSOLE_APP) consoleCfg.appId = process.env.PS_CONSOLE_APP;
  if (process.env.PS_CONSOLE_CACHE_SECONDS) consoleCfg.cacheSeconds = Number(process.env.PS_CONSOLE_CACHE_SECONDS);
}
if (demo) apps = [...apps, demoApp(port)];
if (conformance) apps = [...apps, ...conformanceApps()];

if (apps.length === 0) {
  console.error("No apps configured. Set PS_APPS to an apps.json or run with --demo.");
  process.exit(1);
}

const service = createService({
  apps,
  console: consoleCfg || undefined,
  storeFile: process.env.PS_STORE || null,
  port,
  demoMode: demo,
  conformanceMode: conformance,
  now: conformance && process.env.PS_FAKE_NOW ? () => new Date(process.env.PS_FAKE_NOW) : undefined,
  trustProxy,
  geoHeaders: trustProxy || conformance ? ["cf-ipcountry", "x-vercel-ip-country", "x-ps-country"] : [],
  rateLimit: {
    limit: Number(process.env.PS_RATE_LIMIT || (conformance ? 1000 : 5)),
    windowMs: Number(process.env.PS_RATE_WINDOW_MS || 60_000),
  },
  log(kind, fields) {
    if (kind === "error") console.error("error", JSON.stringify(fields));
    else if (kind === "console") console.log(`console verify ${fields.outcome}${fields.environment ? ` (${fields.environment})` : ""}${fields.status ? ` status ${fields.status}` : ""}`);
    else if (process.env.PS_ACCESS_LOG !== "0") {
      console.log(`${fields.method} ${fields.path} ${fields.status} ${fields.ms}ms`);
    }
  },
});

const STATIC = {
  "/": ["demo/index.html", "text/html; charset=utf-8"],
  "/demo/": ["demo/index.html", "text/html; charset=utf-8"],
  "/demo/index.html": ["demo/index.html", "text/html; charset=utf-8"],
  "/component/privacy-shield-signup.js": ["component/privacy-shield-signup.js", "text/javascript; charset=utf-8"],
  "/demo/spread-logo.svg": ["demo/spread-logo.svg", "image/svg+xml"],
};

function serveStatic(req, res, pathname) {
  const hit = STATIC[pathname];
  if (!hit) return false;
  const [rel, type] = hit;
  const file = path.join(ROOT, rel);
  try {
    const body = fs.readFileSync(file);
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }
  return true;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (demo && (req.method === "GET" || req.method === "HEAD") && serveStatic(req, res, url.pathname)) return;
  service.handle(req, res);
});

server.listen(port, host, () => {
  const base = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`;
  console.log(`pshield-signup ${SERVICE_VERSION} listening on ${base}`);
  console.log(`rules ${service.rules.version} · rate limit ${service.limiter.limit}/${service.limiter.windowMs / 1000}s per IP`);
  if (demo) console.log(`demo page ${base}/ (local demo; demo API key in-process only)`);
  if (service.console) {
    console.log(`console keys: verified at ${service.console.url}/api/api-keys/verify → app ${service.console.appId}, cached ${service.console.cacheMs / 1000}s`);
  }
  if (conformance) console.log("conformance mode: apps conformance-app + conformance-location and the OTP mailbox hook are enabled — never use in production");
  void DEMO_API_KEY;
  void CONFORMANCE_API_KEY;
});
