// <privacy-shield-signup> — plain JavaScript custom element, no dependencies.
// Rules (adult age, guardian requirement, verification, consent record) live on
// the Privacy Shield server; this element only collects input and shows the
// server's decision. No secret keys, no personal data in URLs, no logging.

const COUNTRIES = [["AF","Afghanistan"],["AX","Åland Islands"],["AL","Albania"],["DZ","Algeria"],["AS","American Samoa"],["AD","Andorra"],["AO","Angola"],["AI","Anguilla"],["AQ","Antarctica"],["AG","Antigua and Barbuda"],["AR","Argentina"],["AM","Armenia"],["AW","Aruba"],["AU","Australia"],["AT","Austria"],["AZ","Azerbaijan"],["BS","Bahamas"],["BH","Bahrain"],["BD","Bangladesh"],["BB","Barbados"],["BY","Belarus"],["BE","Belgium"],["BZ","Belize"],["BJ","Benin"],["BM","Bermuda"],["BT","Bhutan"],["BO","Bolivia, Plurinational State of"],["BQ","Bonaire, Sint Eustatius and Saba"],["BA","Bosnia and Herzegovina"],["BW","Botswana"],["BV","Bouvet Island"],["BR","Brazil"],["IO","British Indian Ocean Territory"],["BN","Brunei Darussalam"],["BG","Bulgaria"],["BF","Burkina Faso"],["BI","Burundi"],["CV","Cabo Verde"],["KH","Cambodia"],["CM","Cameroon"],["CA","Canada"],["KY","Cayman Islands"],["CF","Central African Republic"],["TD","Chad"],["CL","Chile"],["CN","China"],["CX","Christmas Island"],["CC","Cocos (Keeling) Islands"],["CO","Colombia"],["KM","Comoros"],["CG","Congo"],["CD","Congo, Democratic Republic of the"],["CK","Cook Islands"],["CR","Costa Rica"],["CI","Côte d'Ivoire"],["HR","Croatia"],["CU","Cuba"],["CW","Curaçao"],["CY","Cyprus"],["CZ","Czechia"],["DK","Denmark"],["DJ","Djibouti"],["DM","Dominica"],["DO","Dominican Republic"],["EC","Ecuador"],["EG","Egypt"],["SV","El Salvador"],["GQ","Equatorial Guinea"],["ER","Eritrea"],["EE","Estonia"],["SZ","Eswatini"],["ET","Ethiopia"],["FK","Falkland Islands (Malvinas)"],["FO","Faroe Islands"],["FJ","Fiji"],["FI","Finland"],["FR","France"],["GF","French Guiana"],["PF","French Polynesia"],["TF","French Southern Territories"],["GA","Gabon"],["GM","Gambia"],["GE","Georgia"],["DE","Germany"],["GH","Ghana"],["GI","Gibraltar"],["GR","Greece"],["GL","Greenland"],["GD","Grenada"],["GP","Guadeloupe"],["GU","Guam"],["GT","Guatemala"],["GG","Guernsey"],["GN","Guinea"],["GW","Guinea-Bissau"],["GY","Guyana"],["HT","Haiti"],["HM","Heard Island and McDonald Islands"],["VA","Holy See"],["HN","Honduras"],["HK","Hong Kong"],["HU","Hungary"],["IS","Iceland"],["IN","India"],["ID","Indonesia"],["IR","Iran, Islamic Republic of"],["IQ","Iraq"],["IE","Ireland"],["IM","Isle of Man"],["IL","Israel"],["IT","Italy"],["JM","Jamaica"],["JP","Japan"],["JE","Jersey"],["JO","Jordan"],["KZ","Kazakhstan"],["KE","Kenya"],["KI","Kiribati"],["KP","Korea, Democratic People's Republic of"],["KR","Korea, Republic of"],["KW","Kuwait"],["KG","Kyrgyzstan"],["LA","Lao People's Democratic Republic"],["LV","Latvia"],["LB","Lebanon"],["LS","Lesotho"],["LR","Liberia"],["LY","Libya"],["LI","Liechtenstein"],["LT","Lithuania"],["LU","Luxembourg"],["MO","Macao"],["MG","Madagascar"],["MW","Malawi"],["MY","Malaysia"],["MV","Maldives"],["ML","Mali"],["MT","Malta"],["MH","Marshall Islands"],["MQ","Martinique"],["MR","Mauritania"],["MU","Mauritius"],["YT","Mayotte"],["MX","Mexico"],["FM","Micronesia, Federated States of"],["MD","Moldova, Republic of"],["MC","Monaco"],["MN","Mongolia"],["ME","Montenegro"],["MS","Montserrat"],["MA","Morocco"],["MZ","Mozambique"],["MM","Myanmar"],["NA","Namibia"],["NR","Nauru"],["NP","Nepal"],["NL","Netherlands, Kingdom of the"],["NC","New Caledonia"],["NZ","New Zealand"],["NI","Nicaragua"],["NE","Niger"],["NG","Nigeria"],["NU","Niue"],["NF","Norfolk Island"],["MK","North Macedonia"],["MP","Northern Mariana Islands"],["NO","Norway"],["OM","Oman"],["PK","Pakistan"],["PW","Palau"],["PS","Palestine, State of"],["PA","Panama"],["PG","Papua New Guinea"],["PY","Paraguay"],["PE","Peru"],["PH","Philippines"],["PN","Pitcairn"],["PL","Poland"],["PT","Portugal"],["PR","Puerto Rico"],["QA","Qatar"],["RE","Réunion"],["RO","Romania"],["RU","Russian Federation"],["RW","Rwanda"],["BL","Saint Barthélemy"],["SH","Saint Helena, Ascension and Tristan da Cunha"],["KN","Saint Kitts and Nevis"],["LC","Saint Lucia"],["MF","Saint Martin (French part)"],["PM","Saint Pierre and Miquelon"],["VC","Saint Vincent and the Grenadines"],["WS","Samoa"],["SM","San Marino"],["ST","Sao Tome and Principe"],["SA","Saudi Arabia"],["SN","Senegal"],["RS","Serbia"],["SC","Seychelles"],["SL","Sierra Leone"],["SG","Singapore"],["SX","Sint Maarten (Dutch part)"],["SK","Slovakia"],["SI","Slovenia"],["SB","Solomon Islands"],["SO","Somalia"],["ZA","South Africa"],["GS","South Georgia and the South Sandwich Islands"],["SS","South Sudan"],["ES","Spain"],["LK","Sri Lanka"],["SD","Sudan"],["SR","Suriname"],["SJ","Svalbard and Jan Mayen"],["SE","Sweden"],["CH","Switzerland"],["SY","Syrian Arab Republic"],["TW","Taiwan, Province of China"],["TJ","Tajikistan"],["TZ","Tanzania, United Republic of"],["TH","Thailand"],["TL","Timor-Leste"],["TG","Togo"],["TK","Tokelau"],["TO","Tonga"],["TT","Trinidad and Tobago"],["TN","Tunisia"],["TR","Türkiye"],["TM","Turkmenistan"],["TC","Turks and Caicos Islands"],["TV","Tuvalu"],["UG","Uganda"],["UA","Ukraine"],["AE","United Arab Emirates"],["GB","United Kingdom of Great Britain and Northern Ireland"],["US","United States of America"],["UM","United States Minor Outlying Islands"],["UY","Uruguay"],["UZ","Uzbekistan"],["VU","Vanuatu"],["VE","Venezuela, Bolivarian Republic of"],["VN","Viet Nam"],["VG","Virgin Islands (British)"],["VI","Virgin Islands (U.S.)"],["WF","Wallis and Futuna"],["EH","Western Sahara"],["YE","Yemen"],["ZM","Zambia"],["ZW","Zimbabwe"]];

const MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const DEFAULT_STRINGS = {
  brand: "Privacy Shield",
  steps: { contact: "Contact", code: "Code", profile: "Details", guardian: "Guardian" },
  contact: {
    title: "Create your account",
    intro: "Enter your email address or phone number and we will send you a one-time code.",
    typeLegend: "Send the code to",
    email: "Email",
    phone: "Phone",
    emailLabel: "Email address",
    emailPlaceholder: "you@example.com",
    phoneLabel: "Phone number",
    phonePlaceholder: "+91 98765 43210",
    submit: "Send code",
    sending: "Sending…",
    invalid: "Enter a valid email address or phone number.",
    policy: "Privacy policy version {version}",
  },
  code: {
    title: "Enter your code",
    intro: "We sent a 6-digit code to {contact}.",
    label: "6-digit code",
    hint: "The code expires in 10 minutes.",
    submit: "Verify code",
    verifying: "Verifying…",
    resend: "Resend code",
    resendIn: "Resend code ({seconds}s)",
    change: "Use a different email or phone",
    invalid: "Enter the 6-digit code.",
  },
  profile: {
    title: "A little about you",
    intro: "This tells us which age rule applies. The decision is made on our server.",
    nationality: "Nationality",
    nationalityPlaceholder: "Select your country",
    birthMonth: "Birth month",
    birthYear: "Birth year",
    monthPlaceholder: "Month",
    yearPlaceholder: "Year",
    note: "We ask for your birth month and year only, not the day.",
    submit: "Continue",
    checking: "Checking…",
    selectNationality: "Select your nationality.",
    selectBirth: "Select your birth month and year.",
  },
  guardianContact: {
    title: "A parent or guardian must approve",
    intro: "Based on your age, nationality and location, you are treated as under {adultAge} for this sign-up. Enter your parent's or guardian's email address or phone number. They will receive a one-time code and must approve before the account can be used.",
    legend: "Guardian's contact",
    email: "Email",
    phone: "Phone",
    emailPlaceholder: "parent@example.com",
    phonePlaceholder: "+91 98765 43210",
    submit: "Send approval code",
    sending: "Sending…",
    back: "Start again",
    invalid: "Enter your parent's or guardian's email address or phone number.",
    same: "Use a contact that is different from yours.",
  },
  guardianCode: {
    title: "Waiting for your guardian",
    intro: "Ask your parent or guardian to enter the 6-digit code we sent to {guardian}. The account is not created until they approve.",
    label: "Guardian's 6-digit code",
    approve: "Approve",
    approving: "Approving…",
    decline: "Guardian declines",
    resend: "Send a new code",
    change: "Use a different guardian contact",
    check: "Check approval status",
    checking: "Checking…",
    pending: "Not approved yet. Ask your guardian to enter the code.",
    invalid: "Enter the 6-digit code from your guardian.",
  },
  approved: {
    title: "You're verified",
    body: "Your consent is recorded. You can continue.",
    summary: "Adult age applied: {adultAge} · Age on record: {age} · Rules {rulesVersion}",
  },
  refused: {
    title: "Sign-up declined",
    guardian: "Your parent or guardian declined, so the account cannot be created.",
    withdrawn: "The consent was withdrawn.",
    again: "Start again",
  },
  errors: {
    network: "Could not reach the verification service. Check your connection and try again.",
    rate_limited: "Too many attempts. Try again in {seconds} seconds.",
    invalid_code: "That code is not right. {attemptsRemaining} tries left.",
    challenge_expired: "This code has expired. Request a new one or start again.",
    challenge_locked: "Too many wrong codes. Request a new one or start again.",
    challenge_used: "This code was already used. Start again.",
    resend_too_soon: "Wait {seconds} seconds before asking for another code.",
    resend_limit: "Too many codes sent. Start again later.",
    policy_version_mismatch: "This page is out of date. Reload the page to continue.",
    unknown_app: "This sign-up form is not configured correctly.",
    origin_not_allowed: "This page is not allowed to use the sign-up service.",
    default: "Something went wrong. Please try again.",
  },
};

const CSS = `
:host {
  display: block;
  font-family: var(--ps-font, inherit);
  font-size: var(--ps-font-size, inherit);
  line-height: 1.5;
  color: var(--ps-fg, inherit);
  -webkit-font-smoothing: antialiased;
}
*, *::before, *::after { box-sizing: border-box; }
.card {
  max-width: var(--ps-max-width, 420px);
  margin: 0 auto;
  padding: var(--ps-padding, 24px);
  background: var(--ps-bg, #ffffff);
  color: var(--ps-fg, #111827);
  border: 1px solid var(--ps-border, #d8dee9);
  border-radius: var(--ps-radius, 14px);
  box-shadow: var(--ps-shadow, 0 1px 2px rgba(15, 23, 42, 0.06));
  font: inherit;
}
.brand { display: flex; align-items: center; gap: 8px; margin-bottom: 14px; color: var(--ps-muted, #6b7280); font-size: 13px; font-weight: 600; letter-spacing: 0.02em; }
.brand-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--ps-accent, #2563eb); flex: none; }
.steps { display: flex; gap: 6px; list-style: none; margin: 0 0 20px; padding: 0; flex-wrap: wrap; }
.steps li { font-size: 12px; color: var(--ps-muted, #6b7280); padding: 3px 9px; border-radius: 999px; border: 1px solid var(--ps-border, #d8dee9); background: transparent; white-space: nowrap; }
.steps li[data-state="done"] { color: var(--ps-accent, #2563eb); border-color: var(--ps-accent, #2563eb); }
.steps li[data-state="current"] { color: var(--ps-accent-fg, #ffffff); background: var(--ps-accent, #2563eb); border-color: var(--ps-accent, #2563eb); font-weight: 600; }
.title { margin: 0 0 6px; font-size: 1.32em; line-height: 1.25; font-weight: 650; color: var(--ps-fg, #111827); outline: none; }
.title:focus-visible { outline: 2px solid var(--ps-accent, #2563eb); outline-offset: 3px; border-radius: 4px; }
.subtitle { margin: 0 0 18px; color: var(--ps-muted, #6b7280); font-size: 0.94em; }
form { margin: 0; }
.field { margin: 0 0 14px; padding: 0; border: 0; min-width: 0; }
.label, legend.label { display: block; padding: 0; margin: 0 0 6px; font-size: 0.9em; font-weight: 600; color: var(--ps-fg, #111827); }
.hint { margin: 6px 0 0; font-size: 0.84em; color: var(--ps-muted, #6b7280); }
.input, .select {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: 10px 12px;
  font: inherit;
  font-size: 16px;
  color: inherit;
  background: var(--ps-input-bg, #ffffff);
  border: 1px solid var(--ps-border, #d8dee9);
  border-radius: var(--ps-field-radius, 10px);
  appearance: none;
}
.select {
  background-image: linear-gradient(45deg, transparent 50%, var(--ps-muted, #6b7280) 50%), linear-gradient(135deg, var(--ps-muted, #6b7280) 50%, transparent 50%);
  background-position: calc(100% - 18px) 50%, calc(100% - 13px) 50%;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
  padding-right: 34px;
}
.input:focus-visible, .select:focus-visible { outline: 2px solid var(--ps-accent, #2563eb); outline-offset: 1px; border-color: var(--ps-accent, #2563eb); }
.input[aria-invalid="true"], .select[aria-invalid="true"] { border-color: var(--ps-error, #b91c1c); }
.input::placeholder { color: var(--ps-muted, #9ca3af); opacity: 1; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.code-input { letter-spacing: 0.35em; font-variant-numeric: tabular-nums; font-weight: 600; text-align: center; font-size: 19px; }
.seg { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px; }
.seg-opt { position: relative; display: block; }
.seg-opt input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.seg-opt span {
  display: flex; align-items: center; justify-content: center;
  min-height: 44px; padding: 8px 10px; cursor: pointer;
  border: 1px solid var(--ps-border, #d8dee9); border-radius: var(--ps-field-radius, 10px);
  font-size: 0.95em; font-weight: 500; color: var(--ps-fg, #111827); background: var(--ps-input-bg, #ffffff);
  user-select: none;
}
.seg-opt input:checked + span { border-color: var(--ps-accent, #2563eb); background: var(--ps-accent-soft, #eff4ff); color: var(--ps-accent-ink, #1d4ed8); font-weight: 650; }
.seg-opt input:focus-visible + span { outline: 2px solid var(--ps-accent, #2563eb); outline-offset: 2px; }
.actions { display: grid; gap: 8px; margin-top: 18px; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  width: 100%; min-height: 46px; padding: 10px 16px;
  font: inherit; font-size: 0.97em; font-weight: 600; line-height: 1.2;
  border-radius: var(--ps-field-radius, 10px); border: 1px solid transparent;
  cursor: pointer; text-decoration: none;
}
.btn:focus-visible { outline: 2px solid var(--ps-accent, #2563eb); outline-offset: 2px; }
.btn[disabled] { opacity: 0.55; cursor: not-allowed; }
.btn.primary { background: var(--ps-accent, #2563eb); color: var(--ps-accent-fg, #ffffff); }
.btn.primary:hover:not([disabled]) { background: var(--ps-accent-hover, #1d4ed8); }
.btn.secondary { background: var(--ps-input-bg, #ffffff); color: var(--ps-fg, #111827); border-color: var(--ps-border, #d8dee9); }
.btn.secondary:hover:not([disabled]) { border-color: var(--ps-muted, #9ca3af); }
.btn.ghost { background: transparent; color: var(--ps-accent, #2563eb); min-height: 40px; font-weight: 550; padding: 6px 8px; }
.btn.ghost:hover:not([disabled]) { text-decoration: underline; }
.btn.danger-link { background: transparent; color: var(--ps-error, #b91c1c); min-height: 40px; font-weight: 550; }
.btn.danger-link:hover:not([disabled]) { text-decoration: underline; }
.alert { margin: 0 0 14px; padding: 10px 12px; border-radius: var(--ps-field-radius, 10px); font-size: 0.9em; border: 1px solid transparent; }
.alert.error { background: var(--ps-error-bg, #fef2f2); color: var(--ps-error, #b91c1c); border-color: var(--ps-error-border, #fecaca); }
.alert.info { background: var(--ps-info-bg, #f1f5f9); color: var(--ps-fg, #334155); border-color: var(--ps-border, #d8dee9); }
.alert:empty { display: none; }
.done-mark { width: 52px; height: 52px; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 2px 0 14px; background: var(--ps-success-bg, #ecfdf5); color: var(--ps-success, #15803d); }
.done-mark svg { width: 26px; height: 26px; }
.done-mark[data-tone="bad"] { background: var(--ps-error-bg, #fef2f2); color: var(--ps-error, #b91c1c); }
.summary { margin: 14px 0 0; padding: 10px 12px; font-size: 0.82em; color: var(--ps-muted, #6b7280); background: var(--ps-info-bg, #f8fafc); border: 1px solid var(--ps-border, #e5e7eb); border-radius: var(--ps-field-radius, 10px); }
.policy { margin: 16px 0 0; font-size: 0.8em; color: var(--ps-muted, #6b7280); }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (max-width: 380px) { .card { padding: 18px; } .row { grid-template-columns: 1fr; } }
`;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function isObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function mergeStrings(base, override) {
  if (!isObject(override)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    out[k] = isObject(v) && isObject(base[k]) ? { ...base[k], ...v } : v;
  }
  return out;
}

function pick(obj, path) {
  return path.split(".").reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function format(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (m, name) => (vars && name in vars && vars[name] != null ? String(vars[name]) : m));
}

function maskContact(type, value) {
  const v = String(value || "");
  if (type === "email") {
    const [local, domain = ""] = v.split("@");
    const l = local.length <= 1 ? "•" : local[0] + "•".repeat(Math.max(1, local.length - 1));
    const d = domain.length <= 3 ? "•".repeat(domain.length) : "•••" + domain.slice(-4);
    return `${l}@${d}`;
  }
  return v.length <= 4 ? "•".repeat(v.length) : "•".repeat(v.length - 4) + v.slice(-4);
}

const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const CROSS_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

class PrivacyShieldSignup extends HTMLElement {
  static get observedAttributes() {
    return ["service", "app-id", "policy-version", "language"];
  }

  static get strings() {
    return DEFAULT_STRINGS;
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => {
      const btn = ev.target.closest?.("[data-action]");
      if (!btn) return;
      ev.preventDefault();
      this._onAction(btn.getAttribute("data-action"));
    });
    this.shadowRoot.addEventListener("input", (ev) => this._onInput(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._onInput(ev));
    this._override = null;
    this._timers = new Set();
    this._ticker = null;
    this._pollTimer = null;
    this._lastStep = null;
    this._resetState();
  }

  _resetState() {
    this._s = {
      step: "contact",
      busy: false,
      error: null,
      notice: null,
      invalidField: null,
      attemptsRemaining: null,
      form: {
        contactType: "email",
        contact: "",
        code: "",
        nationality: "",
        birthMonth: "",
        birthYear: "",
        guardianType: "email",
        guardian: "",
        guardianCode: "",
      },
      challengeId: null,
      deliveryId: null,
      resendUntil: 0,
      consentId: null,
      subjectToken: null,
      decision: null,
      guardianMasked: null,
      guardianChallengeId: null,
      refuseReason: null,
    };
  }

  connectedCallback() {
    this._render();
  }

  disconnectedCallback() {
    this._clearTimers();
    this._stopPolling();
  }

  attributeChangedCallback() {
    if (this.isConnected) this._render();
  }

  get strings() {
    return this._override || {};
  }

  set strings(value) {
    this._override = isObject(value) ? value : null;
    if (this.isConnected) this._render();
  }

  get status() {
    return this._s.step;
  }

  get service() {
    return String(this.getAttribute("service") || "").replace(/\/+$/, "");
  }

  get appId() {
    return this.getAttribute("app-id") || "";
  }

  get apiKey() {
    return this.getAttribute("api-key") || "";
  }

  get policyVersion() {
    return this.getAttribute("policy-version") || "";
  }

  get language() {
    return this.getAttribute("language") || this.getAttribute("lang") || "en";
  }

  _t(key, vars) {
    const strings = mergeStrings(DEFAULT_STRINGS, this._override);
    return format(pick(strings, key) ?? key, vars);
  }

  _emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  _after(fn, ms) {
    const id = setTimeout(() => {
      this._timers.delete(id);
      fn();
    }, ms);
    this._timers.add(id);
    return id;
  }

  _clearTimers() {
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
    if (this._ticker) clearInterval(this._ticker);
    this._ticker = null;
  }

  _stopPolling() {
    if (this._pollTimer) clearTimeout(this._pollTimer);
    this._pollTimer = null;
  }

  async _api(path, body) {
    const base = this.service;
    if (!base) return { ok: false, status: 0, body: { error: "config", message: "service attribute is missing" } };
    let res;
    try {
      const headers = { "Content-Type": "application/json" };
      if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
      res = await fetch(base + path, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    } catch {
      return { ok: false, status: 0, body: { error: "network" } };
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return { ok: res.ok, status: res.status, body: isObject(data) ? data : {} };
  }

  _errorText(body) {
    const code = body.error || "default";
    const strings = mergeStrings(DEFAULT_STRINGS, this._override);
    const template = isObject(strings.errors) && strings.errors[code] ? strings.errors[code] : DEFAULT_STRINGS.errors.default;
    return format(template, {
      seconds: body.retryAfterSeconds ?? 60,
      attemptsRemaining: body.attemptsRemaining ?? 0,
    });
  }

  _setError(body, status) {
    const code = body.error || "default";
    const text = this._errorText(body);
    this._s.error = { code, text };
    this._s.retryAfterSeconds = body.retryAfterSeconds || null;
    const safe = {
      code,
      message: typeof body.message === "string" ? body.message : text,
      status,
    };
    if (body.retryAfterSeconds) safe.retryAfterSeconds = body.retryAfterSeconds;
    if (body.attemptsRemaining != null) safe.attemptsRemaining = body.attemptsRemaining;
    this._emit("ps-error", safe);
  }

  _clearError() {
    this._s.error = null;
    this._s.notice = null;
    this._s.invalidField = null;
  }

  // ---- render -------------------------------------------------------------

  _monthNames() {
    try {
      const loc = this.language;
      const fmt = new Intl.DateTimeFormat(loc, { month: "long", timeZone: "UTC" });
      return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(Date.UTC(2024, i, 15))));
    } catch {
      return MONTHS_EN;
    }
  }

  _stepsHtml() {
    const s = this._s;
    const isMinorPath = s.step.startsWith("guardian") || (s.decision && s.decision.outcome === "child") || s.refuseReason;
    const showGuardian = isMinorPath;
    const keys = showGuardian ? ["contact", "code", "profile", "guardian"] : ["contact", "code", "profile"];
    let current = 0;
    if (s.step === "contact") current = 0;
    else if (s.step === "code") current = 1;
    else if (s.step === "profile") current = 2;
    else if (s.step === "guardian-contact" || s.step === "guardian-code") current = 3;
    else if (s.step === "approved" || s.step === "refused") current = keys.length; // all done
    const labels = { contact: this._t("steps.contact"), code: this._t("steps.code"), profile: this._t("steps.profile"), guardian: this._t("steps.guardian") };
    return (
      '<ol class="steps" part="steps" aria-label="Progress">' +
      keys
        .map((k, i) => {
          const state = i < current ? "done" : i === current ? "current" : "todo";
          return `<li data-state="${state}"${i === current ? ' aria-current="step"' : ""}>${esc(labels[k])}</li>`;
        })
        .join("") +
      "</ol>"
    );
  }

  _shell(titleKey, subtitleKey, bodyHtml, opts = {}) {
    const strings = mergeStrings(DEFAULT_STRINGS, this._override);
    const brand = strings.brand ? `<div class="brand" part="brand"><span class="brand-dot"></span>${esc(strings.brand)}</div>` : "";
    const steps = opts.hideSteps ? "" : this._stepsHtml();
    const title = this._t(titleKey, opts.vars);
    const subtitle = subtitleKey ? this._t(subtitleKey, opts.vars) : "";
    const alert = this._s.error
      ? `<div class="alert error" part="error" role="alert">${esc(this._s.error.text)}</div>`
      : this._s.notice
        ? `<div class="alert info" part="notice" role="status">${esc(this._s.notice)}</div>`
        : "";
    return `${brand}${steps}<h2 class="title" id="ps-title" part="title" tabindex="-1">${esc(title)}</h2>${
      subtitle ? `<p class="subtitle" part="subtitle">${esc(subtitle)}</p>` : ""
    }${alert}${bodyHtml}`;
  }

  _segHtml(name, current, legend, labels) {
    return `<fieldset class="field" part="field">
      <legend class="label">${esc(legend)}</legend>
      <div class="seg" role="radiogroup" aria-label="${esc(legend)}">
        <label class="seg-opt"><input type="radio" name="${name}" value="email" data-field="${name}" ${current === "email" ? "checked" : ""}><span>${esc(labels.email)}</span></label>
        <label class="seg-opt"><input type="radio" name="${name}" value="phone" data-field="${name}" ${current === "phone" ? "checked" : ""}><span>${esc(labels.phone)}</span></label>
      </div>
    </fieldset>`;
  }

  _contactFieldHtml(type, value, fieldName) {
    const isEmail = type === "email";
    const hasError = this._s.invalidField === fieldName;
    return `<div class="field" part="field">
      <label class="label" part="label" for="ps-${fieldName}">${esc(isEmail ? this._t("contact.emailLabel") : this._t("contact.phoneLabel"))}</label>
      <input class="input" part="input" id="ps-${fieldName}" data-field="${fieldName}" type="${isEmail ? "email" : "tel"}"
        inputmode="${isEmail ? "email" : "tel"}" autocomplete="${isEmail ? "email" : "tel"}"
        placeholder="${esc(isEmail ? this._t("contact.emailPlaceholder") : this._t("contact.phonePlaceholder"))}"
        value="${esc(value)}" aria-invalid="${hasError ? "true" : "false"}" ${fieldName === "contact" ? "autofocus" : ""}>
    </div>`;
  }

  _viewContact() {
    const f = this._s.form;
    const body = `<form novalidate data-form="contact">
      ${this._segHtml("contactType", f.contactType, this._t("contact.typeLegend"), { email: this._t("contact.email"), phone: this._t("contact.phone") })}
      ${this._contactFieldHtml(f.contactType, f.contact, "contact")}
      <div class="actions">
        <button class="btn primary" part="button primary" type="submit" ${this._s.busy ? "disabled" : ""}>${esc(this._s.busy ? this._t("contact.sending") : this._t("contact.submit"))}</button>
      </div>
      <p class="policy" part="policy"><slot name="policy">${esc(this._t("contact.policy", { version: this.policyVersion || "—" }))}</slot></p>
    </form>`;
    return this._shell("contact.title", "contact.intro", body);
  }

  _viewCode() {
    const f = this._s.form;
    const hasError = this._s.invalidField === "code";
    const body = `<form novalidate data-form="code">
      <div class="field" part="field">
        <label class="label" part="label" for="ps-code">${esc(this._t("code.label"))}</label>
        <input class="input code-input" part="input" id="ps-code" data-field="code" type="text" inputmode="numeric"
          autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" value="${esc(f.code)}"
          aria-invalid="${hasError ? "true" : "false"}" aria-describedby="ps-code-hint" autofocus>
        <p class="hint" id="ps-code-hint">${esc(this._t("code.hint"))}</p>
      </div>
      <div class="actions">
        <button class="btn primary" part="button primary" type="submit" ${this._s.busy ? "disabled" : ""}>${esc(this._s.busy ? this._t("code.verifying") : this._t("code.submit"))}</button>
        <button class="btn ghost" part="link" type="button" data-action="resend-code" data-cooldown ${this._s.busy ? "disabled" : ""}>${esc(this._t("code.resend"))}</button>
        <button class="btn ghost" part="link" type="button" data-action="change-contact" ${this._s.busy ? "disabled" : ""}>${esc(this._t("code.change"))}</button>
      </div>
    </form>`;
    return this._shell("code.title", "code.intro", body, { vars: { contact: maskContact(f.contactType, f.contact) } });
  }

  _viewProfile() {
    const f = this._s.form;
    const months = this._monthNames();
    const nowYear = new Date().getFullYear();
    const years = [];
    for (let y = nowYear; y >= 1900; y -= 1) years.push(y);
    const natInvalid = this._s.invalidField === "nationality";
    const birthInvalid = this._s.invalidField === "birth";
    const countryOptions = COUNTRIES.map(
      ([code, name]) => `<option value="${code}" ${f.nationality === code ? "selected" : ""}>${esc(name)}</option>`
    ).join("");
    const monthOptions = months
      .map((m, i) => `<option value="${i + 1}" ${String(i + 1) === String(f.birthMonth) ? "selected" : ""}>${esc(m)}</option>`)
      .join("");
    const yearOptions = years.map((y) => `<option value="${y}" ${String(y) === String(f.birthYear) ? "selected" : ""}>${y}</option>`).join("");
    const body = `<form novalidate data-form="profile">
      <div class="field" part="field">
        <label class="label" part="label" for="ps-nationality">${esc(this._t("profile.nationality"))}</label>
        <select class="select" part="select" id="ps-nationality" data-field="nationality" autocomplete="country" aria-invalid="${natInvalid ? "true" : "false"}" autofocus>
          <option value="">${esc(this._t("profile.nationalityPlaceholder"))}</option>
          ${countryOptions}
        </select>
      </div>
      <div class="row">
        <div class="field" part="field">
          <label class="label" part="label" for="ps-birth-month">${esc(this._t("profile.birthMonth"))}</label>
          <select class="select" part="select" id="ps-birth-month" data-field="birthMonth" aria-invalid="${birthInvalid ? "true" : "false"}">
            <option value="">${esc(this._t("profile.monthPlaceholder"))}</option>
            ${monthOptions}
          </select>
        </div>
        <div class="field" part="field">
          <label class="label" part="label" for="ps-birth-year">${esc(this._t("profile.birthYear"))}</label>
          <select class="select" part="select" id="ps-birth-year" data-field="birthYear" aria-invalid="${birthInvalid ? "true" : "false"}">
            <option value="">${esc(this._t("profile.yearPlaceholder"))}</option>
            ${yearOptions}
          </select>
        </div>
      </div>
      <p class="hint">${esc(this._t("profile.note"))}</p>
      <div class="actions">
        <button class="btn primary" part="button primary" type="submit" ${this._s.busy ? "disabled" : ""}>${esc(this._s.busy ? this._t("profile.checking") : this._t("profile.submit"))}</button>
      </div>
    </form>`;
    return this._shell("profile.title", "profile.intro", body);
  }

  _viewGuardianContact() {
    const f = this._s.form;
    const d = this._s.decision || {};
    const body = `<form novalidate data-form="guardian-contact">
      ${this._segHtml("guardianType", f.guardianType, this._t("guardianContact.legend"), { email: this._t("guardianContact.email"), phone: this._t("guardianContact.phone") })}
      ${this._guardianFieldHtml(f.guardianType, f.guardian)}
      <div class="actions">
        <button class="btn primary" part="button primary" type="submit" ${this._s.busy ? "disabled" : ""}>${esc(this._s.busy ? this._t("guardianContact.sending") : this._t("guardianContact.submit"))}</button>
        <button class="btn ghost" part="link" type="button" data-action="back" ${this._s.busy ? "disabled" : ""}>${esc(this._t("guardianContact.back"))}</button>
      </div>
    </form>`;
    return this._shell("guardianContact.title", "guardianContact.intro", body, { vars: { adultAge: d.adultAge ?? 18 } });
  }

  _guardianFieldHtml(type, value) {
    const isEmail = type === "email";
    const hasError = this._s.invalidField === "guardian";
    const label = isEmail ? this._t("guardianContact.email") : this._t("guardianContact.phone");
    return `<div class="field" part="field">
      <label class="label" part="label" for="ps-guardian">${esc(label)}</label>
      <input class="input" part="input" id="ps-guardian" data-field="guardian" type="${isEmail ? "email" : "tel"}"
        inputmode="${isEmail ? "email" : "tel"}" autocomplete="off"
        placeholder="${esc(isEmail ? this._t("guardianContact.emailPlaceholder") : this._t("guardianContact.phonePlaceholder"))}"
        value="${esc(value)}" aria-invalid="${hasError ? "true" : "false"}" autofocus>
    </div>`;
  }

  _viewGuardianCode() {
    const f = this._s.form;
    const hasError = this._s.invalidField === "guardianCode";
    const body = `<form novalidate data-form="guardian-code">
      <div class="field" part="field">
        <label class="label" part="label" for="ps-guardian-code">${esc(this._t("guardianCode.label"))}</label>
        <input class="input code-input" part="input" id="ps-guardian-code" data-field="guardianCode" type="text" inputmode="numeric"
          autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" value="${esc(f.guardianCode)}"
          aria-invalid="${hasError ? "true" : "false"}" autofocus>
      </div>
      <div class="actions">
        <button class="btn primary" part="button primary" type="submit" data-approve ${this._s.busy ? "disabled" : ""}>${esc(this._s.busy ? this._t("guardianCode.approving") : this._t("guardianCode.approve"))}</button>
        <button class="btn secondary" part="button" type="button" data-action="check-status" ${this._s.busy ? "disabled" : ""}>${esc(this._s.busy ? this._t("guardianCode.checking") : this._t("guardianCode.check"))}</button>
        <button class="btn ghost" part="link" type="button" data-action="resend-guardian" ${this._s.busy ? "disabled" : ""}>${esc(this._t("guardianCode.resend"))}</button>
        <button class="btn ghost" part="link" type="button" data-action="change-guardian" ${this._s.busy ? "disabled" : ""}>${esc(this._t("guardianCode.change"))}</button>
        <button class="btn danger-link" part="link" type="button" data-action="decline" ${this._s.busy ? "disabled" : ""}>${esc(this._t("guardianCode.decline"))}</button>
      </div>
    </form>`;
    return this._shell("guardianCode.title", "guardianCode.intro", body, {
      vars: { guardian: this._s.guardianMasked || "•••" },
    });
  }

  _viewApproved() {
    const d = this._s.decision || {};
    const summary = format(this._t("approved.summary"), {
      adultAge: d.adultAge ?? "",
      age: d.age ?? "",
      rulesVersion: d.rulesVersion ?? "",
    });
    const body = `<div class="done-mark" part="status">${CHECK_SVG}</div>
      <p class="subtitle" part="subtitle">${esc(this._t("approved.body"))}</p>
      <p class="summary" part="notice">${esc(summary)}</p>`;
    return this._shell("approved.title", null, body, { hideSteps: false });
  }

  _viewRefused() {
    const reason = this._s.refuseReason === "withdrawn" ? "withdrawn" : "guardian";
    const body = `<div class="done-mark" data-tone="bad" part="status">${CROSS_SVG}</div>
      <p class="subtitle" part="subtitle">${esc(this._t("refused." + reason))}</p>
      <div class="actions">
        <button class="btn secondary" part="button" type="button" data-action="reset">${esc(this._t("refused.again"))}</button>
      </div>`;
    return this._shell("refused.title", null, body, { hideSteps: true });
  }

  _render() {
    if (!this.shadowRoot) return;
    const s = this._s;
    let inner;
    if (s.step === "contact") inner = this._viewContact();
    else if (s.step === "code") inner = this._viewCode();
    else if (s.step === "profile") inner = this._viewProfile();
    else if (s.step === "guardian-contact") inner = this._viewGuardianContact();
    else if (s.step === "guardian-code") inner = this._viewGuardianCode();
    else if (s.step === "approved") inner = this._viewApproved();
    else inner = this._viewRefused();

    this.shadowRoot.innerHTML = `<style>${CSS}</style><section class="card" part="card">${inner}</section>`;
    const lang = this.getAttribute("language") || this.getAttribute("lang");
    if (lang) this.shadowRoot.querySelector(".card")?.setAttribute("lang", lang);

    this._wire();
    const stepChanged = this._lastStep !== s.step;
    this._lastStep = s.step;
    if (stepChanged) {
      const title = this.shadowRoot.querySelector("#ps-title");
      if (title) title.focus({ preventScroll: false });
    } else if (s.invalidField || s.error) {
      const target =
        this.shadowRoot.querySelector(`[data-field="${s.invalidField}"]`) ||
        this.shadowRoot.querySelector("input, select") ||
        this.shadowRoot.querySelector("#ps-title");
      if (target) target.focus();
    }
    if (stepChanged) this._stopTickerIfGone();
    this._updateCooldown();
  }

  _wire() {
    const form = this.shadowRoot.querySelector("form");
    if (form) {
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        this._onSubmit(form.getAttribute("data-form"));
      });
    }
  }

  _onInput(ev) {
    const el = ev.target;
    const field = el?.getAttribute?.("data-field");
    if (!field || !(field in this._s.form)) return;
    this._s.form[field] = el.value;
    if (field === "contactType" || field === "guardianType") {
      // Switching email/phone changes the visible input label; re-render quietly.
      setTimeout(() => {
        this._s.invalidField = null;
        this._s.error = null;
        this._render();
        this.shadowRoot.querySelector(`[data-field="${field === "contactType" ? "contact" : "guardian"}"]`)?.focus();
      }, 0);
    } else if (this._s.invalidField === field || (field.startsWith("birth") && this._s.invalidField === "birth")) {
      this._s.invalidField = null;
      this._s.error = null;
      el.setAttribute("aria-invalid", "false");
    }
  }

  // ---- actions ------------------------------------------------------------

  async _onSubmit(formName) {
    if (this._s.busy) return;
    this._clearError();
    if (formName === "contact") return this._submitContact();
    if (formName === "code") return this._submitCode();
    if (formName === "profile") return this._submitProfile();
    if (formName === "guardian-contact") return this._submitGuardian();
    if (formName === "guardian-code") return this._submitGuardianDecision(true);
  }

  async _onAction(action) {
    if (this._s.busy) return;
    if (action === "change-contact") {
      this._clearError();
      this._s.step = "contact";
      this._s.code = "";
      this._s.challengeId = null;
      this._render();
      return;
    }
    if (action === "resend-code") return this._resendCode();
    if (action === "back") {
      this._clearTimers();
      this._stopPolling();
      this._resetState();
      this._lastStep = null;
      this._render();
      return;
    }
    if (action === "resend-guardian") return this._submitGuardian(true);
    if (action === "change-guardian") {
      this._clearError();
      this._s.step = "guardian-contact";
      this._s.guardianChallengeId = null;
      this._render();
      return;
    }
    if (action === "check-status") return this._checkStatus(true);
    if (action === "decline") return this._submitGuardianDecision(false);
    if (action === "reset") {
      this._clearTimers();
      this._stopPolling();
      this._resetState();
      this._lastStep = null;
      this._render();
    }
  }

  _validateEmailPhone(type, value) {
    const v = String(value || "").trim();
    if (!v) return false;
    if (type === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 254;
    const digits = v.replace(/[\s\-().]/g, "");
    return /^\+?\d{7,15}$/.test(digits);
  }

  async _submitContact() {
    const f = this._s.form;
    if (!this._validateEmailPhone(f.contactType, f.contact)) {
      this._s.invalidField = "contact";
      this._s.error = { code: "validation", text: this._t("contact.invalid") };
      this._render();
      return;
    }
    this._s.busy = true;
    this._render();
    const payload = {
      appId: this.appId,
      policyVersion: this.policyVersion,
      contact: { type: f.contactType, value: f.contact.trim() },
      language: this.language,
    };
    const r = await this._api("/v1/signup/start", payload);
    this._s.busy = false;
    if (!r.ok) {
      this._setError(r.body, r.status);
      this._render();
      return;
    }
    this._s.challengeId = r.body.challengeId;
    this._s.deliveryId = r.body.deliveryId;
    this._s.resendUntil = Date.now() + (r.body.resendAfterSeconds ?? 30) * 1000;
    this._s.code = "";
    this._s.form.code = "";
    this._s.step = "code";
    this._render();
  }

  async _resendCode() {
    if (!this._s.challengeId) return;
    this._clearError();
    this._s.busy = true;
    this._render();
    const r = await this._api("/v1/signup/resend", { appId: this.appId, challengeId: this._s.challengeId });
    this._s.busy = false;
    if (!r.ok) {
      this._setError(r.body, r.status);
      this._render();
      return;
    }
    this._s.deliveryId = r.body.deliveryId;
    this._s.resendUntil = Date.now() + (r.body.resendAfterSeconds ?? 30) * 1000;
    this._s.form.code = "";
    this._render();
  }

  async _submitCode() {
    const code = String(this._s.form.code || "").trim();
    if (!/^\d{6}$/.test(code)) {
      this._s.invalidField = "code";
      this._s.error = { code: "validation", text: this._t("code.invalid") };
      this._render();
      return;
    }
    // The server verifies the code together with nationality and birth, so one
    // verify request is sent from the profile step.
    this._clearError();
    this._s.step = "profile";
    this._render();
  }

  async _submitProfile() {
    const f = this._s.form;
    if (!f.nationality) {
      this._s.invalidField = "nationality";
      this._s.error = { code: "validation", text: this._t("profile.selectNationality") };
      this._render();
      return;
    }
    if (!f.birthMonth || !f.birthYear) {
      this._s.invalidField = "birth";
      this._s.error = { code: "validation", text: this._t("profile.selectBirth") };
      this._render();
      return;
    }
    this._s.busy = true;
    this._render();
    const r = await this._api("/v1/signup/verify", {
      appId: this.appId,
      challengeId: this._s.challengeId,
      code: String(f.code || "").trim(),
      nationality: f.nationality,
      birth: { month: Number(f.birthMonth), year: Number(f.birthYear) },
    });
    this._s.busy = false;
    if (!r.ok) {
      if (r.body.error === "invalid_code" || r.body.error === "challenge_locked" || r.body.error === "challenge_expired" || r.body.error === "challenge_used") {
        // Send the person back to the code step so they can retry or resend.
        this._s.form.code = "";
        this._s.step = "code";
      }
      this._setError(r.body, r.status);
      this._render();
      return;
    }
    this._s.consentId = r.body.consentId;
    this._s.subjectToken = r.body.subjectToken;
    this._s.decision = r.body.decision;
    if (r.body.status === "approved") {
      this._s.step = "approved";
      this._render();
      this._emit("ps-approved", { status: "approved", consentId: this._s.consentId, decision: this._s.decision });
      return;
    }
    this._s.step = "guardian-contact";
    this._render();
  }

  async _submitGuardian(resend = false) {
    const f = this._s.form;
    if (!resend && !this._validateEmailPhone(f.guardianType, f.guardian)) {
      this._s.invalidField = "guardian";
      this._s.error = { code: "validation", text: this._t("guardianContact.invalid") };
      this._render();
      return;
    }
    this._clearError();
    this._s.busy = true;
    this._render();
    const r = await this._api("/v1/signup/guardian/challenge", {
      appId: this.appId,
      consentId: this._s.consentId,
      subjectToken: this._s.subjectToken,
      guardian: { type: f.guardianType, value: f.guardian.trim() },
    });
    this._s.busy = false;
    if (!r.ok) {
      this._setError(r.body, r.status);
      this._render();
      return;
    }
    this._s.guardianChallengeId = r.body.challengeId;
    this._s.guardianMasked = r.body.guardianMasked;
    this._s.form.guardianCode = "";
    this._s.step = "guardian-code";
    this._render();
    this._emit("ps-guardian-pending", {
      consentId: this._s.consentId,
      guardianMasked: this._s.guardianMasked,
      decision: this._s.decision,
    });
    this._startPolling();
  }

  async _submitGuardianDecision(approve) {
    const f = this._s.form;
    const code = String(f.guardianCode || "").trim();
    if (approve && !/^\d{6}$/.test(code)) {
      this._s.invalidField = "guardianCode";
      this._s.error = { code: "validation", text: this._t("guardianCode.invalid") };
      this._render();
      return;
    }
    this._clearError();
    this._s.busy = true;
    this._render();
    const payload = {
      appId: this.appId,
      consentId: this._s.consentId,
      challengeId: this._s.guardianChallengeId,
      approve,
    };
    if (approve) payload.code = code;
    const r = await this._api("/v1/signup/guardian/decision", payload);
    this._s.busy = false;
    if (!r.ok) {
      this._setError(r.body, r.status);
      this._render();
      return;
    }
    this._stopPolling();
    if (r.body.status === "approved") {
      this._s.decision = r.body.decision || this._s.decision;
      this._s.step = "approved";
      this._render();
      this._emit("ps-approved", {
        status: "approved",
        consentId: this._s.consentId,
        decision: this._s.decision,
        verification: r.body.verification || null,
      });
      return;
    }
    this._s.refuseReason = "guardian_declined";
    this._s.step = "refused";
    this._render();
    this._emit("ps-refused", { reason: "guardian_declined", consentId: this._s.consentId });
  }

  _startPolling(delayMs = 60_000) {
    this._stopPolling();
    this._pollTimer = setTimeout(async () => {
      this._pollTimer = null;
      if (this._s.step !== "guardian-code") return;
      const result = await this._checkStatus(false);
      if (this._s.step !== "guardian-code") return;
      const next = result && result.retryAfterSeconds ? (result.retryAfterSeconds + 3) * 1000 : 60_000;
      this._startPolling(next);
    }, delayMs);
  }

  async _checkStatus(manual) {
    if (!this._s.consentId || !this._s.subjectToken) return null;
    if (manual) {
      this._clearError();
      this._s.busy = true;
      this._render();
    }
    const r = await this._api("/v1/signup/status", {
      appId: this.appId,
      consentId: this._s.consentId,
      subjectToken: this._s.subjectToken,
    });
    if (manual) this._s.busy = false;
    if (r.ok) {
      const st = r.body.status;
      if (st === "approved" && this._s.step === "guardian-code") {
        this._stopPolling();
        this._s.decision = r.body.decision || this._s.decision;
        this._s.step = "approved";
        this._render();
        this._emit("ps-approved", { status: "approved", consentId: this._s.consentId, decision: this._s.decision });
        return { status: "approved" };
      }
      if (st === "refused" && this._s.step === "guardian-code") {
        this._stopPolling();
        this._s.refuseReason = "guardian_declined";
        this._s.step = "refused";
        this._render();
        this._emit("ps-refused", { reason: "guardian_declined", consentId: this._s.consentId });
        return { status: "refused" };
      }
      if (st === "withdrawn") {
        this._stopPolling();
        this._s.refuseReason = "withdrawn";
        this._s.step = "refused";
        this._render();
        return { status: "withdrawn" };
      }
      if (manual) {
        this._s.notice = this._t("guardianCode.pending");
        this._render();
      }
      return { status: st };
    }
    if (r.status === 429) {
      const wait = r.body.retryAfterSeconds || 60;
      if (manual) {
        this._s.error = { code: "rate_limited", text: this._t("errors.rate_limited", { seconds: wait }) };
        this._render();
      }
      return { error: "rate_limited", retryAfterSeconds: wait };
    }
    if (manual) {
      this._setError(r.body, r.status);
      this._render();
    }
    return { error: r.body.error || "error" };
  }

  // ---- cooldown ticker ----------------------------------------------------

  _updateCooldown() {
    const btn = this.shadowRoot?.querySelector?.("[data-cooldown]");
    if (!btn) {
      if (this._ticker) {
        clearInterval(this._ticker);
        this._ticker = null;
      }
      return;
    }
    const left = Math.ceil((this._s.resendUntil - Date.now()) / 1000);
    if (left > 0) {
      btn.disabled = true;
      btn.textContent = this._t("code.resendIn", { seconds: left });
      if (!this._ticker) this._ticker = setInterval(() => this._updateCooldown(), 1000);
    } else {
      btn.disabled = this._s.busy;
      btn.textContent = this._t("code.resend");
      if (this._ticker) {
        clearInterval(this._ticker);
        this._ticker = null;
      }
    }
  }

  _stopTickerIfGone() {
    if (!this.shadowRoot?.querySelector?.("[data-cooldown]") && this._ticker) {
      clearInterval(this._ticker);
      this._ticker = null;
    }
  }

  // ---- public methods -----------------------------------------------------

  reset() {
    this._clearTimers();
    this._stopPolling();
    this._resetState();
    this._lastStep = null;
    this._render();
  }

  async withdraw() {
    if (!this._s.consentId || !this._s.subjectToken) throw new Error("Nothing to withdraw");
    const r = await this._api("/v1/consent/withdraw", {
      appId: this.appId,
      consentId: this._s.consentId,
      subjectToken: this._s.subjectToken,
    });
    if (!r.ok) throw new Error(r.body?.message || "Withdrawal failed");
    this._stopPolling();
    this._s.refuseReason = "withdrawn";
    this._s.step = "refused";
    this._render();
    this._emit("ps-refused", { reason: "withdrawn", consentId: this._s.consentId });
    return r.body;
  }
}

if (!customElements.get("privacy-shield-signup")) {
  customElements.define("privacy-shield-signup", PrivacyShieldSignup);
}

globalThis.PrivacyShieldSignup = PrivacyShieldSignup;
export default PrivacyShieldSignup;
