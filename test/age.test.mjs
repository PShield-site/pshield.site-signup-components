import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadAgeRules, computeAge, evaluateAge, ruleFor, assertRules } from "../rules/evaluate-age.mjs";

const rules = loadAgeRules();
const countries = JSON.parse(fs.readFileSync(new URL("../data/countries.v1.json", import.meta.url), "utf8")).countries;
const iso = new Set(countries.map((c) => c.code));

test("age table is versioned, sourced and free of overlapping mappings", () => {
  assert.equal(rules.schema, "pshield.age-rules.v1");
  assert.equal(rules.default.age, 18);
  assert.equal(rules.comparison.default, "strictest");
  assert.equal(rules.rules.length, 26);
  assertRules(rules);
  for (const r of rules.rules) {
    assert.ok(r.source && r.source.instrument, `${r.id} has an instrument`);
    assert.ok(r.basis && r.basis.length > 20, `${r.id} has a basis`);
    assert.ok(["verified", "provisional"].includes(r.verification), `${r.id} verification tier`);
    for (const c of r.appliesTo) assert.ok(iso.has(c), `${r.id}: ${c} is an ISO alpha-2 code`);
  }
  // India is the owner-specified anchor for DPDP.
  const india = ruleFor(rules, "IN");
  assert.equal(india.ruleId, "india");
  assert.equal(india.age, 18);
});

test("unknown or unlisted country falls back to 18", () => {
  for (const code of ["AQ", "XX", "", null, undefined, "ZZ"]) {
    const r = ruleFor(rules, code);
    assert.equal(r.age, 18);
    assert.equal(r.ruleId, "default-18");
    assert.equal(r.matched, false);
  }
});

test("EU rule covers every EU and EEA member and not the UK", () => {
  for (const c of ["DE", "FR", "IT", "ES", "NL", "PL", "SE", "NO", "IS", "LI"]) {
    assert.equal(ruleFor(rules, c).age, 16, c);
    assert.equal(ruleFor(rules, c).ruleId, "eu", c);
  }
  assert.equal(ruleFor(rules, "GB").age, 13);
  assert.equal(ruleFor(rules, "GB").ruleId, "uk");
});

test("borderline birth month is treated as the younger age", () => {
  const now = new Date("2026-12-25T10:00:00Z");
  // Born in the current month: birthday may still be ahead, so younger.
  assert.equal(computeAge({ month: 12, year: 2008 }, now), 17);
  // Born last month: birthday has passed.
  assert.equal(computeAge({ month: 11, year: 2008 }, now), 18);
  // Born earlier this year: birthday has passed.
  assert.equal(computeAge({ month: 1, year: 2008 }, now), 18);
  // Exactly 18 in the current month is still treated as 17 -> child in India.
  const d = evaluateAge(rules, { birth: { month: 12, year: 2008 }, nationality: "IN", locationCountry: "IN", now });
  assert.equal(d.age, 17);
  assert.equal(d.outcome, "child");
  assert.equal(d.consentRequirement, "guardian");
  // One month earlier is an adult.
  const a = evaluateAge(rules, { birth: { month: 11, year: 2008 }, nationality: "IN", locationCountry: "IN", now });
  assert.equal(a.age, 18);
  assert.equal(a.outcome, "adult");
});

test("borderline rule holds in a non-December month including year rollover", () => {
  const june = new Date("2026-06-15T00:00:00Z");
  assert.equal(computeAge({ month: 6, year: 2010 }, june), 15);
  assert.equal(computeAge({ month: 5, year: 2010 }, june), 16);
  assert.equal(computeAge({ month: 7, year: 2010 }, june), 15);
  // 16-year rule (Germany): current-month birthday stays a child.
  const child = evaluateAge(rules, { birth: { month: 6, year: 2010 }, nationality: "DE", locationCountry: "DE", now: june });
  assert.equal(child.adultAge, 16);
  assert.equal(child.outcome, "child");
  const adult = evaluateAge(rules, { birth: { month: 5, year: 2010 }, nationality: "DE", locationCountry: "DE", now: june });
  assert.equal(adult.outcome, "adult");
  // December 2010 born, checked in January 2027.
  const jan = new Date("2027-01-05T00:00:00Z");
  assert.equal(computeAge({ month: 12, year: 2010 }, jan), 16);
  assert.equal(computeAge({ month: 1, year: 2010 }, jan), 16);
});

test("newborn in the current month clamps at 0", () => {
  const now = new Date("2026-12-25T00:00:00Z");
  assert.equal(computeAge({ month: 12, year: 2026 }, now), 0);
  assert.equal(computeAge({ month: 1, year: 2026 }, now), 0);
});

test("invalid birth month or year is rejected", () => {
  const now = new Date("2026-12-25T00:00:00Z");
  for (const bad of [{ month: 0, year: 2000 }, { month: 13, year: 2000 }, { month: 5, year: 2027 }, { month: 5, year: 1800 }, { month: 5 }, {}, null]) {
    assert.equal(computeAge(bad, now), null, JSON.stringify(bad));
  }
  assert.throws(() => evaluateAge(rules, { birth: { month: 0, year: 2000 }, nationality: "IN", now }));
});

test("strictest comparison takes the higher of nationality and location adult ages", () => {
  const now = new Date("2026-12-25T00:00:00Z");
  const birth = { month: 1, year: 2010 }; // 16 (17 before Jan 1)
  // age = 2026 - 2010 - 0 = 16
  // India nationality (18) + Germany location (16) -> 18 applies -> child
  const a = evaluateAge(rules, { birth, nationality: "IN", locationCountry: "DE", now });
  assert.equal(a.age, 16);
  assert.equal(a.ageByNationality, 18);
  assert.equal(a.ageByLocation, 16);
  assert.equal(a.adultAge, 18);
  assert.equal(a.outcome, "child");
  // Germany nationality + India location -> 18 applies -> child
  const b = evaluateAge(rules, { birth, nationality: "DE", locationCountry: "IN", now });
  assert.equal(b.adultAge, 18);
  assert.equal(b.outcome, "child");
  // Germany + Germany -> 16 -> adult at 16
  const c = evaluateAge(rules, { birth, nationality: "DE", locationCountry: "DE", now });
  assert.equal(c.adultAge, 16);
  assert.equal(c.outcome, "adult");
});

test("comparison setting can pick nationality or location instead of strictest", () => {
  const now = new Date("2026-12-25T00:00:00Z");
  const birth = { month: 1, year: 2010 };
  const nat = evaluateAge(rules, { birth, nationality: "IN", locationCountry: "DE", now, comparison: "nationality" });
  assert.equal(nat.adultAge, 18);
  assert.equal(nat.outcome, "child");
  const loc = evaluateAge(rules, { birth, nationality: "IN", locationCountry: "DE", now, comparison: "location" });
  assert.equal(loc.adultAge, 16);
  assert.equal(loc.outcome, "adult");
  assert.throws(() => evaluateAge(rules, { birth, nationality: "IN", now, comparison: "lenient" }));
});

test("unknown location uses the default 18 and does not lower the nationality rule", () => {
  const now = new Date("2026-12-25T00:00:00Z");
  const birth = { month: 1, year: 2010 };
  const r = evaluateAge(rules, { birth, nationality: "DE", locationCountry: null, now });
  assert.equal(r.ageByNationality, 16);
  assert.equal(r.ageByLocation, 18);
  assert.equal(r.adultAge, 18);
  assert.equal(r.locationCountry, null);
  assert.equal(r.locationKnown, false);
  assert.equal(r.outcome, "child");
});

test("location in an unlisted country is kept on the decision but uses 18", () => {
  const now = new Date("2026-12-25T00:00:00Z");
  const r = evaluateAge(rules, { birth: { month: 1, year: 2010 }, nationality: "DE", locationCountry: "US", now });
  assert.equal(r.locationCountry, "US");
  assert.equal(r.locationKnown, false);
  assert.equal(r.ageByLocation, 18);
  assert.equal(r.adultAge, 18);
});

test("country-specific ages from the table are applied", () => {
  const now = new Date("2026-12-25T00:00:00Z");
  const cases = [
    ["BR", 12, 2014], // 12-year rule: born Jan 2014 is 12 -> adult
    ["CN", 14, 2012],
    ["KR", 14, 2012],
    ["GB", 13, 2013],
    ["ZA", 18, 2008],
    ["JP", 16, 2010],
  ];
  for (const [code, age, year] of cases) {
    const r = evaluateAge(rules, { birth: { month: 1, year }, nationality: code, locationCountry: code, now });
    assert.equal(r.adultAge, age, code);
    assert.equal(r.age, 2026 - year, code);
    assert.equal(r.outcome, "adult", code);
  }
  // Brazil: under-12 is a child.
  const br = evaluateAge(rules, { birth: { month: 1, year: 2015 }, nationality: "BR", locationCountry: "BR", now });
  assert.equal(br.age, 11);
  assert.equal(br.outcome, "child");
  // South Africa: 17-year-old is still a child.
  const za = evaluateAge(rules, { birth: { month: 1, year: 2009 }, nationality: "ZA", locationCountry: "ZA", now });
  assert.equal(za.age, 17);
  assert.equal(za.outcome, "child");
  assert.equal(za.consentRequirement, "guardian");
});
