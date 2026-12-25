// Pure age evaluator. The server is the only caller that decides access; this
// module is exported so tests and the conformance runner can exercise the
// same rules without an HTTP round trip.

import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const RULES_PATH = fileURLToPath(new URL("./age-rules.v1.json", import.meta.url));

export function loadAgeRules(path = RULES_PATH) {
  const rules = JSON.parse(fs.readFileSync(path, "utf8"));
  assertRules(rules);
  return rules;
}

export function assertRules(rules) {
  if (rules?.schema !== "pshield.age-rules.v1") throw new Error("unsupported age rules schema");
  if (!Number.isInteger(rules.default?.age)) throw new Error("rules.default.age missing");
  if (!Array.isArray(rules.rules)) throw new Error("rules.rules missing");
  const seen = new Set();
  for (const r of rules.rules) {
    if (!r.id || !Array.isArray(r.appliesTo) || !Number.isInteger(r.age)) throw new Error("malformed rule " + r.id);
    if (r.age < 0 || r.age > 30) throw new Error("rule age out of range " + r.id);
    for (const c of r.appliesTo) {
      if (seen.has(c)) throw new Error("country mapped by two rules: " + c);
      seen.add(c);
    }
  }
  const allowed = rules.comparison?.allowed ?? [];
  if (!allowed.includes(rules.comparison?.default)) throw new Error("bad default comparison");
}

export function rulesDigest(rules) {
  return crypto.createHash("sha256").update(JSON.stringify(rules)).digest("hex");
}

export function isCountryCode(rules, code) {
  if (typeof code !== "string") return false;
  return rules.rules.some((r) => r.appliesTo.includes(code));
}

// The rule that covers a jurisdiction, or the table's conservative default.
export function ruleFor(rules, countryCode) {
  const code = typeof countryCode === "string" ? countryCode.trim().toUpperCase() : "";
  if (/^[A-Z]{2}$/.test(code)) {
    const hit = rules.rules.find((r) => r.appliesTo.includes(code));
    if (hit) {
      return {
        ruleId: hit.id,
        age: hit.age,
        consent: hit.consent,
        verification: hit.verification,
        basis: hit.basis,
        source: hit.source,
        matched: true,
      };
    }
  }
  return {
    ruleId: rules.default.ruleId,
    age: rules.default.age,
    consent: "guardian",
    verification: "default",
    basis: rules.default.basis,
    source: null,
    matched: false,
  };
}

// Birth month and year only. If the birth month is the current month (or later
// in the year), the birthday may still be ahead, so the person is treated as
// the younger age. That is the borderline rule required by the component spec.
export function computeAge(birth, now = new Date()) {
  const month = Number(birth?.month);
  const year = Number(birth?.year);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(year) || year < 1900) return null;
  const cy = now.getUTCFullYear();
  const cm = now.getUTCMonth() + 1;
  if (year > cy) return null;
  const raw = cy - year - (month >= cm ? 1 : 0);
  return Math.max(0, raw);
}

export function evaluateAge(rules, input) {
  const now = input.now instanceof Date ? input.now : new Date(input.now);
  const comparison = input.comparison ?? rules.comparison.default;
  if (!(rules.comparison.allowed ?? []).includes(comparison)) {
    throw new Error("unknown comparison " + comparison);
  }
  const age = computeAge(input.birth, now);
  if (age === null) throw new Error("invalid birth month or year");

  const nat = ruleFor(rules, input.nationality);
  const loc = ruleFor(rules, input.locationCountry);

  const adultAge =
    comparison === "nationality"
      ? nat.age
      : comparison === "location"
        ? loc.age
        : Math.max(nat.age, loc.age);

  const decisive = adultAge === nat.age ? nat : loc;
  const outcome = age >= adultAge ? "adult" : "child";

  return {
    age,
    outcome,
    adultAge,
    comparison,
    nationality: typeof input.nationality === "string" ? input.nationality.trim().toUpperCase() : null,
    locationCountry: typeof input.locationCountry === "string" && /^[A-Za-z]{2}$/.test(input.locationCountry.trim()) ? input.locationCountry.trim().toUpperCase() : null,
    locationKnown: loc.matched,
    ageByNationality: nat.age,
    ageByLocation: loc.age,
    ruleIds: { nationality: nat.ruleId, location: loc.ruleId, decisive: decisive.ruleId },
    consentRequirement: outcome === "child" ? decisive.consent || "guardian" : null,
    rulesVersion: rules.version,
    rulesDigest: rulesDigest(rules),
  };
}
