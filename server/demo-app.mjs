// Local demo configuration only. The API key below is a fixed placeholder used
// by the bundled demo page (api-key attribute) and the demo host-check route
// inside the demo process; it must never be used for a real deployment. Create
// real apps with `node server/admin.mjs create-app`.

import { sha256Hex } from "./tokens.mjs";

export const DEMO_API_KEY = "ps_demo_local_only_not_a_real_key_9c1f2a7b";

export const DEMO_POLICY_TEXT =
  "I agree to Spread's Privacy Notice (version 1). Spread will use the contact details I entered to create my account. " +
  "If I am below the adult age that applies to me, my parent or guardian must approve before my account is created. " +
  "I can withdraw this consent at any time.";

export function demoApp(port) {
  return {
    id: "demo-spread",
    name: "Spread (demo)",
    allowedOrigins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`],
    comparison: "strictest",
    retentionDays: 365,
    policy: { version: "1", textId: "spread-signup-v1", text: DEMO_POLICY_TEXT },
    apiKeySha256: sha256Hex(DEMO_API_KEY),
    apiKeyHint: "ps_demo_local_only_not_a_real_key_9c1f2a7b",
  };
}

// Conformance mode only (server/server.mjs --conformance). These apps exist so
// spec/conformance/run.mjs can exercise the flows over real HTTP; they are
// never loaded in a production configuration.
export const CONFORMANCE_API_KEY = "ps_conformance_local_only_not_a_real_key_5e2d7c1a";
export const CONFORMANCE_LOCATION_API_KEY = "ps_conformance_location_local_only_not_a_real_7d3b";

const CONFORMANCE_POLICY_TEXT =
  "I agree to the conformance app's Privacy Notice (version 1): my contact, nationality and birth month/year are used to decide whether guardian consent is required, and I can withdraw at any time.";

export function conformanceApps() {
  const shared = {
    allowedOrigins: ["https://conformance.example"],
    retentionDays: 365,
    policy: { version: "1", text: CONFORMANCE_POLICY_TEXT },
  };
  return [
    { ...shared, apiKeySha256: sha256Hex(CONFORMANCE_API_KEY), id: "conformance-app", name: "Conformance App", comparison: "strictest", policy: { ...shared.policy, textId: "conformance-app-policy-v1" } },
    { ...shared, apiKeySha256: sha256Hex(CONFORMANCE_LOCATION_API_KEY), id: "conformance-location", name: "Conformance Location App", comparison: "location", policy: { ...shared.policy, textId: "conformance-location-policy-v1" } },
  ];
}
