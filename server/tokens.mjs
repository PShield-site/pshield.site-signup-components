// One-time codes and capability tokens. Only hashes are stored.

import crypto from "node:crypto";

export function newId(prefix, bytes = 16) {
  return `${prefix}_${crypto.randomBytes(bytes).toString("base64url")}`;
}

export function newOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashCode(pepper, challengeId, code) {
  return crypto.createHmac("sha256", pepper).update(`${challengeId}:${code}`).digest("hex");
}

export function newToken() {
  return crypto.randomBytes(32).toString("base64url");
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function safeEqualString(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function maskContact(type, value) {
  if (type === "email") {
    const [local, domain] = String(value).split("@");
    const l = local.length <= 1 ? "•" : local[0] + "•".repeat(Math.max(1, local.length - 1));
    const d = domain.length <= 3 ? "•".repeat(domain.length) : "•".repeat(Math.min(3, domain.length)) + domain.slice(-Math.min(4, domain.length));
    return `${l}@${d}`;
  }
  const s = String(value);
  return s.length <= 4 ? "•".repeat(s.length) : "•".repeat(s.length - 4) + s.slice(-4);
}
