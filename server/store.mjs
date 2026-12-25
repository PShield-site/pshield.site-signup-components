// Small JSON-file store (atomic replace). One process owns the file; the
// service serialises writes because Node runs handlers on one thread.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const EMPTY = () => ({ schema: "pshield.signup-store.v1", challenges: {}, consents: {}, outbox: [], meta: {} });

export function createStore({ file = null } = {}) {
  let state = EMPTY();
  if (file && fs.existsSync(file)) {
    state = JSON.parse(fs.readFileSync(file, "utf8"));
    state.challenges ||= {};
    state.consents ||= {};
    state.outbox ||= [];
    state.meta ||= {};
  }
  function persist() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  function sweep(nowMs) {
    let changed = false;
    for (const [id, c] of Object.entries(state.challenges)) {
      if (c.expiresAt < nowMs && c.keepUntil && c.keepUntil < nowMs) {
        delete state.challenges[id];
        changed = true;
      }
    }
    for (const [id, r] of Object.entries(state.consents)) {
      if (r.expiresAt && Date.parse(r.expiresAt) <= nowMs) {
        delete state.consents[id];
        changed = true;
      }
    }
    if (state.outbox.length > 200) {
      state.outbox = state.outbox.slice(-200);
      changed = true;
    }
    if (changed) persist();
    return changed;
  }
  return { state, persist, sweep };
}
