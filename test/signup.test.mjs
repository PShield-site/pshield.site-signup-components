import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, fullStart, testApp, TEST_API_KEY, TEST_API_KEY_2 } from "./helpers.mjs";

const HOST = { authorization: `Bearer ${TEST_API_KEY}` };
const startAndVerify = async (env, { nationality = "IN", month = 1, year = 1990, geo = "IN", contact } = {}) => {
  const s = await fullStart(env, contact ? { contact, geo } : { geo });
  const v = await env.call("/v1/signup/verify", {
    body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality, birth: { month, year } },
    headers: { "x-ps-country": geo },
  });
  return { s, v };
};

test("adult sign-up: OTP verified, server approves, consent record is complete", async () => {
  const env = await makeEnv();
  try {
    const s = await fullStart(env, { geo: "IN" });
    const v = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(v.status, 200);
    assert.equal(v.body.status, "approved");
    assert.ok(v.body.consentId.startsWith("cs_"));
    assert.ok(v.body.subjectToken.length >= 32);
    assert.equal(v.body.decision.outcome, "adult");
    assert.equal(v.body.decision.age, 36);
    assert.equal(v.body.decision.adultAge, 18);
    assert.equal(v.body.decision.rulesVersion, "2026.12.25.1");
    assert.equal(v.body.decision.locationSource, undefined);
    // No personal data echoed in the verify response.
    assert.ok(!JSON.stringify(v.body).includes("person@example.com"));

    const h = await env.call(`/v1/consents/${v.body.consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.equal(h.status, 200);
    const c = h.body.consent;
    assert.equal(c.status, "approved");
    assert.equal(c.appId, "test-app");
    assert.deepEqual(c.subject, { contactType: "email", contact: "person@example.com", verifiedAt: "2026-12-25T10:00:00.000Z" });
    assert.equal(c.policy.version, "1");
    assert.equal(c.policy.textId, "test-policy-v1");
    assert.match(c.policy.sha256, /^[0-9a-f]{64}$/);
    assert.equal(c.policy.text, "Test privacy policy text, version 1.");
    assert.equal(c.nationality, "IN");
    assert.equal(c.locationCountry, "IN");
    assert.equal(c.birth.month, 1);
    assert.equal(c.birth.year, 1990);
    assert.deepEqual(c.verification, { method: "email_otp", at: "2026-12-25T10:00:00.000Z" });
    assert.equal(c.createdAt, "2026-12-25T10:00:00.000Z");
    assert.equal(c.decidedAt, "2026-12-25T10:00:00.000Z");
    assert.equal(c.guardian, null);
    assert.ok(c.expiresAt.startsWith("2027-12-25"));
    assert.equal(c.subjectTokenHash, undefined);
    assert.ok(c.history.some((e) => e.event === "subject.verified"));
    assert.ok(c.history.some((e) => e.event === "consent.approved"));
    assert.equal(env.sent[0].contact, "person@example.com");
    assert.equal(env.sent[0].appName, "Test App");
    assert.match(env.sent[0].code, /^\d{6}$/);
  } finally {
    await env.close();
  }
});

test("borderline birth month: same month is a child, previous month is an adult", async () => {
  const env = await makeEnv();
  try {
    // Born December 2008, checked 25 December 2026: 17, child under India's 18.
    const young = await startAndVerify(env, { nationality: "IN", month: 12, year: 2008, geo: "IN" });
    assert.equal(young.v.body.status, "guardian_required");
    assert.equal(young.v.body.decision.age, 17);
    assert.equal(young.v.body.decision.outcome, "child");
    assert.equal(young.v.body.decision.consentRequirement, "guardian");

    // Born November 2008: 18, adult.
    const old = await startAndVerify(env, { nationality: "IN", month: 11, year: 2008, geo: "IN", contact: { type: "email", value: "older@example.com" } });
    assert.equal(old.v.body.status, "approved");
    assert.equal(old.v.body.decision.age, 18);
    assert.equal(old.v.body.decision.outcome, "adult");
  } finally {
    await env.close();
  }
});

test("strictest rule over HTTP: nationality and location are compared, higher wins", async () => {
  const env = await makeEnv();
  try {
    // German nationality (16) but located in India (18) -> 18 applies; age 16 -> child.
    const cross = await startAndVerify(env, { nationality: "DE", month: 1, year: 2010, geo: "IN" });
    assert.equal(cross.v.body.status, "guardian_required");
    assert.equal(cross.v.body.decision.ageByNationality, 16);
    assert.equal(cross.v.body.decision.ageByLocation, 18);
    assert.equal(cross.v.body.decision.adultAge, 18);
    assert.equal(cross.v.body.decision.ruleIds.decisive, "india");

    // German nationality (16) in Germany (16) -> 16 applies; age 16 -> adult.
    const local = await startAndVerify(env, { nationality: "DE", month: 1, year: 2010, geo: "DE", contact: { type: "email", value: "de@example.com" } });
    assert.equal(local.v.body.status, "approved");
    assert.equal(local.v.body.decision.adultAge, 16);
    assert.equal(local.v.body.decision.outcome, "adult");

    // Unknown location -> default 18 applies; 16-year-old German is a child.
    const unknown = await startAndVerify(env, { nationality: "DE", month: 1, year: 2010, geo: "", contact: { type: "email", value: "noloc@example.com" } });
    assert.equal(unknown.v.body.status, "guardian_required");
    assert.equal(unknown.v.body.decision.locationCountry, null);
    assert.equal(unknown.v.body.decision.locationKnown, false);
    assert.equal(unknown.v.body.decision.ageByLocation, 18);
    assert.equal(unknown.v.body.decision.adultAge, 18);
  } finally {
    await env.close();
  }
});

test("the comparison setting is honoured per application", async () => {
  const { sha256Hex } = await import("../server/tokens.mjs");
  const apps = [
    testApp(),
    testApp({ id: "loc-app", comparison: "location", policy: { version: "1", text: "Location-compared app policy.", textId: "loc-v1" }, apiKeySha256: sha256Hex(TEST_API_KEY_2) }),
  ];
  const env = await makeEnv({ apps });
  try {
    const locKey = { authorization: `Bearer ${TEST_API_KEY_2}` };
    const s = await fullStart(env, { appId: "loc-app", geo: "DE", headers: locKey });
    const v = await env.call("/v1/signup/verify", {
      body: { appId: "loc-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 2010 } },
      headers: { "x-ps-country": "DE", ...locKey },
    });
    assert.equal(v.status, 200);
    assert.equal(v.body.decision.comparison, "location");
    assert.equal(v.body.decision.ageByNationality, 18);
    assert.equal(v.body.decision.ageByLocation, 16);
    assert.equal(v.body.decision.adultAge, 16);
    assert.equal(v.body.status, "approved");
  } finally {
    await env.close();
  }
});

test("child sign-up waits for guardian approval and records how the guardian verified", async () => {
  const env = await makeEnv();
  try {
    const s = await fullStart(env, { contact: { type: "phone", value: "+91 98765 43210" }, geo: "IN" });
    const v = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 12, year: 2010 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(v.status, 200);
    assert.equal(v.body.status, "guardian_required");
    assert.equal(v.body.decision.age, 15);
    const { consentId, subjectToken } = v.body;

    // Host sees it blocked (pending) before the guardian acts.
    let h = await env.call(`/v1/consents/${consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.equal(h.body.consent.status, "guardian_pending");
    assert.equal(h.body.consent.verification, null);
    let st = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId, subjectToken } });
    assert.equal(st.body.status, "guardian_pending");

    // Guardian contact must differ from the child's own contact.
    const same = await env.call("/v1/signup/guardian/challenge", {
      body: { appId: "test-app", consentId, subjectToken, guardian: { type: "phone", value: "+919876543210" } },
    });
    assert.equal(same.status, 400);
    assert.equal(same.body.error, "guardian_contact_invalid");

    const g = await env.call("/v1/signup/guardian/challenge", {
      body: { appId: "test-app", consentId, subjectToken, guardian: { type: "email", value: "Parent@Example.com" } },
    });
    assert.equal(g.status, 202);
    assert.equal(g.body.guardianMasked, "p•••••@•••.com");
    assert.equal(g.body.channel, "email");
    const guardianCode = env.lastCode(g.body.challengeId);
    assert.match(guardianCode, /^\d{6}$/);
    assert.notEqual(guardianCode, s.code);
    const gmsg = env.sent[env.sent.length - 1];
    assert.equal(gmsg.kind, "guardian");
    assert.equal(gmsg.contact, "parent@example.com");
    assert.equal(gmsg.guardian.policyVersion, "1");

    // Wrong guardian code does not approve.
    const wrong = await env.call("/v1/signup/guardian/decision", {
      body: { appId: "test-app", consentId, challengeId: g.body.challengeId, approve: true, code: "000000" === guardianCode ? "111111" : "000000" },
    });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error, "invalid_code");
    assert.equal(wrong.body.attemptsRemaining, 4);

    // Correct guardian code approves.
    const d = await env.call("/v1/signup/guardian/decision", {
      body: { appId: "test-app", consentId, challengeId: g.body.challengeId, approve: true, code: guardianCode },
    });
    assert.equal(d.status, 200);
    assert.equal(d.body.status, "approved");
    assert.equal(d.body.verification.method, "guardian_email_otp");

    h = await env.call(`/v1/consents/${consentId}`, { method: "GET", headers: HOST, origin: "" });
    const c = h.body.consent;
    assert.equal(c.status, "approved");
    assert.equal(c.subject.contact, "+919876543210");
    assert.equal(c.guardian.contact, "parent@example.com");
    assert.equal(c.guardian.contactType, "email");
    assert.equal(c.guardian.verifiedAt, c.decidedAt);
    assert.equal(c.verification.method, "guardian_email_otp");
    assert.equal(c.subject.verifiedAt, "2026-12-25T10:00:00.000Z");
    assert.ok(c.history.some((e) => e.event === "guardian.challenged"));
    assert.ok(c.history.some((e) => e.event === "guardian.approved"));
    assert.ok(c.expiresAt.startsWith("2027-12-25"));

    st = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId, subjectToken } });
    assert.equal(st.body.status, "approved");
    assert.equal(st.body.decision.outcome, "child");
  } finally {
    await env.close();
  }
});

test("guardian refusal: status refused, cannot be withdrawn, host sees reason", async () => {
  const env = await makeEnv();
  try {
    const { v } = await startAndVerify(env, { nationality: "IN", month: 1, year: 2012, geo: "IN" });
    assert.equal(v.body.status, "guardian_required");
    const { consentId, subjectToken } = v.body;
    const g = await env.call("/v1/signup/guardian/challenge", {
      body: { appId: "test-app", consentId, subjectToken, guardian: { type: "email", value: "parent@example.com" } },
    });
    const d = await env.call("/v1/signup/guardian/decision", {
      body: { appId: "test-app", consentId, challengeId: g.body.challengeId, approve: false },
    });
    assert.equal(d.status, 200);
    assert.equal(d.body.status, "refused");
    assert.equal(d.body.reason, "guardian_declined");
    const st = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId, subjectToken } });
    assert.equal(st.body.status, "refused");
    assert.equal(st.body.reason, "guardian_declined");
    const w = await env.call("/v1/consent/withdraw", { body: { appId: "test-app", consentId, subjectToken } });
    assert.equal(w.status, 409);
    const h = await env.call(`/v1/consents/${consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.equal(h.body.consent.status, "refused");
    assert.equal(h.body.consent.guardian.declinedAt, h.body.consent.decidedAt);
  } finally {
    await env.close();
  }
});

test("one-time code: retry limit, expiry, cooldown, invalidation on resend, no replay", async () => {
  const env = await makeEnv();
  try {
    const s = await fullStart(env, { geo: "IN" });
    // Immediate resend is cooled down.
    const tooSoon = await env.call("/v1/signup/resend", { body: { appId: "test-app", challengeId: s.challengeId } });
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.body.error, "resend_too_soon");
    assert.ok(tooSoon.body.retryAfterSeconds > 0);

    // After the cooldown a new code is issued and the old one stops working.
    env.advance(31_000);
    const r = await env.call("/v1/signup/resend", { body: { appId: "test-app", challengeId: s.challengeId } });
    assert.equal(r.status, 202);
    const newCode = env.lastCode(s.challengeId);
    assert.notEqual(newCode, s.code);
    const oldTry = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(oldTry.status, 400);
    assert.equal(oldTry.body.error, "invalid_code");
    assert.equal(oldTry.body.attemptsRemaining, 4);

    // Three more wrong tries (attempts 2-4) report the remaining count; the fifth wrong try locks it.
    for (let i = 0; i < 3; i += 1) {
      const bad = await env.call("/v1/signup/verify", {
        body: { appId: "test-app", challengeId: s.challengeId, code: "123456", nationality: "IN", birth: { month: 1, year: 1990 } },
        headers: { "x-ps-country": "IN" },
      });
      assert.equal(bad.status, 400, `attempt ${i + 2}`);
      assert.equal(bad.body.error, "invalid_code");
      assert.equal(bad.body.attemptsRemaining, 3 - i, `attempt ${i + 2}`);
    }
    const lock = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: "123456", nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(lock.status, 423);
    assert.equal(lock.body.error, "challenge_locked");
    assert.equal(lock.body.attemptsRemaining, 0);
    // Even the right code cannot unlock it.
    const afterLock = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: newCode, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(afterLock.status, 423);
    assert.equal(afterLock.body.error, "challenge_locked");

    // Expiry on a fresh challenge.
    const s2 = await fullStart(env, { geo: "IN", contact: { type: "email", value: "later@example.com" } });
    env.advance(10 * 60_000 + 1);
    const exp = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s2.challengeId, code: s2.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(exp.status, 410);
    assert.equal(exp.body.error, "challenge_expired");

    // Successful verify, then replay of the same challenge is refused.
    const s3 = await fullStart(env, { geo: "IN", contact: { type: "email", value: "once@example.com" } });
    const ok = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s3.challengeId, code: s3.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(ok.status, 200);
    const replay = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s3.challengeId, code: s3.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error, "challenge_used");
  } finally {
    await env.close();
  }
});

test("input validation and configuration failures are explicit", async () => {
  const env = await makeEnv();
  try {
    const badContact = await env.call("/v1/signup/start", { body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "not-an-email" } } });
    assert.equal(badContact.status, 400);
    const badPhone = await env.call("/v1/signup/start", { body: { appId: "test-app", policyVersion: "1", contact: { type: "phone", value: "123" } } });
    assert.equal(badPhone.status, 400);
    const badPolicy = await env.call("/v1/signup/start", { body: { appId: "test-app", policyVersion: "99", contact: { type: "email", value: "a@b.co" } } });
    assert.equal(badPolicy.status, 409);
    assert.equal(badPolicy.body.error, "policy_version_mismatch");
    const badApp = await env.call("/v1/signup/start", { body: { appId: "nope", policyVersion: "1", contact: { type: "email", value: "a@b.co" } } });
    assert.equal(badApp.status, 404);
    assert.equal(badApp.body.error, "unknown_app");

    const s = await fullStart(env, { geo: "IN" });
    const badNat = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "ZZ", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(badNat.status, 400);
    // A rejected profile does not burn the code.
    const future = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 2030 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(future.status, 400);
    const good = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(good.status, 200);
    assert.equal(good.body.status, "approved");

    const noToken = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId: good.body.consentId, subjectToken: "wrong" } });
    assert.equal(noToken.status, 401);
    const noConsent = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId: "cs_missing", subjectToken: "wrong" } });
    assert.equal(noConsent.status, 404);
    const garbage = await fetch(env.url + "/v1/signup/start", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TEST_API_KEY}`, origin: "https://host.example", "x-forwarded-for": "198.51.100.200" },
      body: "{not json",
    });
    assert.equal(garbage.status, 400);
    assert.equal((await garbage.json()).error, "invalid_json");
  } finally {
    await env.close();
  }
});

test("browser origins are restricted per application, and CORS headers are returned only to allowed origins", async () => {
  const env = await makeEnv();
  try {
    const pre = await fetch(env.url + "/v1/signup/start", {
      method: "OPTIONS",
      headers: { origin: "https://host.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type, authorization" },
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "https://host.example");
    assert.match(pre.headers.get("access-control-allow-headers"), /content-type/i);
    assert.match(pre.headers.get("access-control-allow-headers"), /authorization/i);
    assert.match(pre.headers.get("access-control-allow-headers"), /x-api-key/i);

    const allowed = await env.call("/v1/signup/start", {
      body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "cors@example.com" } },
      headers: { origin: "https://host.example" },
    });
    assert.equal(allowed.status, 202);
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://host.example");
    assert.equal(allowed.headers.get("ratelimit-limit"), "1000");

    const denied = await env.call("/v1/signup/start", {
      body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "cors2@example.com" } },
      headers: { origin: "https://evil.example" },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error, "origin_not_allowed");
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
  } finally {
    await env.close();
  }
});

test("withdrawal by the person and by the host; deletion removes the record", async () => {
  const env = await makeEnv();
  try {
    const a = await startAndVerify(env, { contact: { type: "email", value: "withdraw@example.com" } });
    assert.equal(a.v.body.status, "approved");
    const { consentId, subjectToken } = a.v.body;

    const w = await env.call("/v1/consent/withdraw", { body: { appId: "test-app", consentId, subjectToken } });
    assert.equal(w.status, 200);
    assert.equal(w.body.status, "withdrawn");
    assert.equal(w.body.withdrawnAt, "2026-12-25T10:00:00.000Z");
    const again = await env.call("/v1/consent/withdraw", { body: { appId: "test-app", consentId, subjectToken } });
    assert.equal(again.status, 200);
    const st = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId, subjectToken } });
    assert.equal(st.body.status, "withdrawn");
    let h = await env.call(`/v1/consents/${consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.equal(h.body.consent.status, "withdrawn");
    assert.ok(h.body.consent.history.some((e) => e.event === "consent.withdrawn" && e.detail.by === "subject"));

    // Host-side withdrawal with the API key.
    const b = await startAndVerify(env, { contact: { type: "email", value: "hostwithdraw@example.com" } });
    const hw = await env.call(`/v1/consents/${b.v.body.consentId}/withdraw`, { method: "POST", body: {}, headers: HOST, origin: "" });
    assert.equal(hw.status, 200);
    assert.equal(hw.body.status, "withdrawn");

    // Deletion removes the record entirely.
    const del = await env.call(`/v1/consents/${b.v.body.consentId}`, { method: "DELETE", headers: HOST, origin: "" });
    assert.equal(del.status, 200);
    assert.equal(del.body.deleted, true);
    const gone = await env.call(`/v1/consents/${b.v.body.consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.equal(gone.status, 404);
    assert.equal(env.service.store.state.consents[b.v.body.consentId], undefined);
  } finally {
    await env.close();
  }
});

test("retention: approved records expire after the app's retention window; pending sign-ups expire after 7 days", async () => {
  const env = await makeEnv({ apps: [testApp({ retentionDays: 30 })] });
  try {
    const a = await startAndVerify(env, { contact: { type: "email", value: "retain@example.com" } });
    assert.equal(a.v.body.status, "approved");
    const h1 = await env.call(`/v1/consents/${a.v.body.consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.ok(h1.body.consent.expiresAt.startsWith("2027-01-24"));
    env.advance(31 * 24 * 60 * 60_000);
    const h2 = await env.call(`/v1/consents/${a.v.body.consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.equal(h2.status, 404);

    const child = await startAndVerify(env, { nationality: "IN", month: 1, year: 2012, geo: "IN", contact: { type: "email", value: "pending@example.com" } });
    assert.equal(child.v.body.status, "guardian_required");
    env.advance(8 * 24 * 60 * 60_000);
    const st = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId: child.v.body.consentId, subjectToken: child.v.body.subjectToken } });
    assert.equal(st.status, 404);
  } finally {
    await env.close();
  }
});

test("contacts are normalised and never appear in URLs, status responses or error messages", async () => {
  const env = await makeEnv();
  try {
    const s = await fullStart(env, { contact: { type: "email", value: "  Mixed.Case@Example.COM " }, geo: "IN" });
    const v = await env.call("/v1/signup/verify", {
      body: { appId: "test-app", challengeId: s.challengeId, code: s.code, nationality: "IN", birth: { month: 1, year: 1990 } },
      headers: { "x-ps-country": "IN" },
    });
    assert.equal(v.body.status, "approved");
    const st = await env.call("/v1/signup/status", { body: { appId: "test-app", consentId: v.body.consentId, subjectToken: v.body.subjectToken } });
    assert.ok(!JSON.stringify(st.body).includes("mixed.case"));
    const h = await env.call(`/v1/consents/${v.body.consentId}`, { method: "GET", headers: HOST, origin: "" });
    assert.equal(h.body.consent.subject.contact, "mixed.case@example.com");
    // The sent messages are the only place the code and contact meet, and both are server-side.
    assert.equal(env.sent[0].contact, "mixed.case@example.com");
    const err = await env.call("/v1/signup/start", { body: { appId: "test-app", policyVersion: "1", contact: { type: "email", value: "Mixed.Case@Example.COM" } }, headers: { "x-ps-country": "IN" } });
    assert.ok(!JSON.stringify(err.body).includes("Mixed.Case"));
  } finally {
    await env.close();
  }
});
