// Bank connections: balances (and later transactions) fetched from the bank.
// SpareBank 1 directly ("Personlig klient": each person registers their own
// client); Revolut through Enable Banking (later).
//
// Everything about the login stays on this device: the client id and secret,
// and the tokens, are kept in IndexedDB, encrypted with a key that can't be
// read out of the browser. The calls go through the household's sync server
// (server/worker.js, /bank/*), which passes them on and stores nothing.
// Which app account a bank account feeds, and whose device fetches it, is
// synced (setting bankfeed:<account id>), so a joint account is fetched once.

const SB1_AUTHORIZE = "https://api.sparebank1.no/oauth/authorize";
// Copying from the portal can bring invisible characters along (zero-width
// spaces); the bank then answers only «invalid_request»
const cleanId = (s) => String(s || "").replace(/[^A-Za-z0-9-]/g, "");
const cleanSecret = (s) => String(s || "").replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, "");
function cleanConn(conn) {
  return { ...conn, clientId: cleanId(conn.clientId), clientSecret: cleanSecret(conn.clientSecret), finInst: cleanId(conn.finInst) || null };
}
const SB1_DEFAULT_BANK = "fid-ostlandet"; // SpareBank 1 Østlandet
const BANK_FETCH_EVERY = 3 * 3600e3; // at most every three hours by itself

// ---- Storage on the device (IndexedDB, encrypted) ----

const BankVault = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("draupnir-bank", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve((this.db = req.result));
      req.onerror = () => reject(req.error);
    });
  },
  async raw(op, key, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", op === "get" ? "readonly" : "readwrite");
      const store = tx.objectStore("kv");
      const req = op === "get" ? store.get(key) : op === "put" ? store.put(value, key) : store.delete(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  // A key that can be used here but never read out (extractable: false)
  async key() {
    let k = await this.raw("get", "key");
    if (!k) {
      k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      await this.raw("put", "key", k);
    }
    return k;
  },
  async get(name) {
    const box = await this.raw("get", name);
    if (!box) return null;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv }, await this.key(), box.data);
    return JSON.parse(new TextDecoder().decode(plain));
  },
  async put(name, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await this.key(), new TextEncoder().encode(JSON.stringify(value)));
    await this.raw("put", name, { iv, data });
  },
  remove(name) { return this.raw("delete", name); },
};

// ---- Calls through the sync server ----

class BankError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

// A bank that says «too many requests» (429) is left alone for a while: the
// banks' terms forbid hammering them, and SpareBank 1 can close the access
const BANK_WAIT_DEFAULT = 15 * 60e3;
const bankWaitKey = (p) => `draupnir-bank-wait-${p}`;
const bankDataCall = (path) => path.startsWith("sb1/api/") || path.startsWith("eb/accounts/");
function bankWaitError(p, until) {
  const at = new Date(until).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
  return new BankError(`${BANK_PROVIDERS[p].name} ber appen vente litt (for mange hentinger). Prøv igjen etter kl. ${at}.`, 429);
}

async function bankFetch(path, { method = "GET", body, headers = {} } = {}) {
  const p = path.startsWith("eb/") ? "eb" : "sb1";
  const wait = Number(localStorage.getItem(bankWaitKey(p)) || 0);
  if (bankDataCall(path) && wait > Date.now()) throw bankWaitError(p, wait);
  const s = householdState();
  if (!s || !syncUrl()) throw new BankError("Bankkobling krever en husstand (Oppsett → Data og synk).");
  const k = await keys();
  let res;
  try {
    res = await fetch(`${syncUrl()}/bank/${path}`, {
      method, body, headers: { "X-Draupnir": `${s.id}.${k.auth}`, ...headers } });
  } catch {
    throw new BankError("Fikk ikke kontakt med serveren. Er du på nett?");
  }
  if (res.status === 401 && !path.includes("/api/") && !path.startsWith("eb/")) throw new BankError("Husstandsnøkkelen er ikke gyldig lenger.", 401);
  if (res.status === 403 && (await res.clone().text()).startsWith("bank not enabled")) {
    throw new BankError("Serveren har ikke slått på bankkobling for denne husstanden.", 403);
  }
  if (res.status === 429) {
    const after = Number(res.headers.get("Retry-After"));
    const until = Date.now() + (after > 0 ? Math.max(after * 1000, 60e3) : BANK_WAIT_DEFAULT);
    localStorage.setItem(bankWaitKey(p), String(until));
    throw bankWaitError(p, until);
  }
  return res;
}

// ---- SpareBank 1 login ----

function bankRedirectUri(conn) {
  return conn?.redirectUri || `${syncUrl()}/bank/sb1/callback`;
}
// state = random . base64(the app's own address), so the server knows where to send the browser back
function bankState() {
  const ret = location.href.replace(/#.*/, "");
  const state = `${crypto.randomUUID().replace(/-/g, "")}.${btoa(ret).replace(/=+$/, "")}`;
  sessionStorage.setItem("draupnir-bank-state", state);
  sessionStorage.removeItem("draupnir-bank-provider");
  return state;
}

async function sb1StartLogin(conn) {
  conn = cleanConn(conn);
  await BankVault.put("sb1", conn);
  const url = new URL(SB1_AUTHORIZE);
  url.search = new URLSearchParams({ client_id: conn.clientId, response_type: "code",
    redirect_uri: bankRedirectUri(conn), state: bankState(),
    ...(conn.finInst ? { finInst: conn.finInst } : {}) });
  location.href = url.href;
}

async function sb1Token(conn, params) {
  const res = await bankFetch("sb1/token", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: cleanId(conn.clientId), client_secret: cleanSecret(conn.clientSecret), redirect_uri: bankRedirectUri(conn), ...params }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const expired = data.error === "invalid_grant";
    throw new BankError(expired ? "Innloggingen i SpareBank 1 har gått ut. Logg inn på nytt."
      : `SpareBank 1 svarte ${res.status}${data.error ? ` (${data.error})` : ""}.`, expired ? 401 : res.status);
  }
  return { ...conn,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || conn.refreshToken,
    expires: Date.now() + (Number(data.expires_in) || 600) * 1000,
    needsLogin: false };
}

// The code from the bank: in the address after the server sent us back
// (#sb1code=…), or pasted by hand when the redirect is to localhost
function bankCheckState(state) {
  const expected = sessionStorage.getItem("draupnir-bank-state");
  sessionStorage.removeItem("draupnir-bank-state");
  if (!expected || state !== expected) throw new BankError("Innloggingen kom ikke fra denne appen. Prøv igjen.");
}

async function sb1FinishLogin(code, state) {
  bankCheckState(state);
  const conn = await BankVault.get("sb1");
  if (!conn) throw new BankError("Fant ikke oppsettet for SpareBank 1. Prøv igjen.");
  const next = await sb1Token(conn, { grant_type: "authorization_code", code });
  next.person = me || null;
  next.connectedAt = Date.now();
  await BankVault.put("sb1", next);
  return next;
}

async function sb1Conn() {
  let conn = await BankVault.get("sb1");
  if (!conn?.refreshToken && !conn?.accessToken) return null;
  if (conn.needsLogin) throw new BankError("Logg inn i SpareBank 1 på nytt.", 401);
  if (!conn.accessToken || conn.expires - 60e3 < Date.now()) {
    try {
      conn = await sb1Token(conn, { grant_type: "refresh_token", refresh_token: conn.refreshToken });
    } catch (e) {
      if (e.status === 401 || e.status === 400) await BankVault.put("sb1", { ...conn, needsLogin: true });
      throw e;
    }
    await BankVault.put("sb1", conn);
  }
  return conn;
}

async function sb1Api(path) {
  const conn = await sb1Conn();
  if (!conn) throw new BankError("SpareBank 1 er ikke koblet til.");
  const res = await bankFetch(`sb1/api/${path}`, { headers: { Authorization: `Bearer ${conn.accessToken}` } });
  if (res.status === 401) {
    await BankVault.put("sb1", { ...conn, accessToken: null });
    throw new BankError("SpareBank 1 avviste innloggingen. Logg inn på nytt.", 401);
  }
  if (!res.ok) throw new BankError(`SpareBank 1 svarte ${res.status}.`, res.status);
  return res.json();
}

// What kind of account the bank says it is, as a name: «BSU», «Sparekonto» …
const BANK_KIND_LABELS = [
  ["BSU", /bsu/i],
  ["Aksjesparekonto", /aksjespar|\bask\b|stock ?saving/i],
  ["Skattetrekkskonto", /skatt|tax/i],
  ["Pensjonskonto", /pensjon|pension|\bips\b/i],
  ["Kredittkort", /credit|kredit/i],
  ["Valutakonto", /currency|valuta/i],
  ["Sparekonto", /sav|spar|høyrente|hoyrente|deposit|plassering/i],
  ["Brukskonto", /current|standard|bruk|lønn|checking|everyday/i],
];
function bankKindLabel(kind) {
  return BANK_KIND_LABELS.find(([, re]) => re.test(kind || ""))?.[0] || "Konto";
}
// The bank sends the owner's full name for an account never given a name of
// its own («Ola Nordmann»): that is no name for an account
function isOwnerName(name, owner = "") {
  const n = String(name || "").trim().toLowerCase();
  if (!n) return true;
  if (owner && n === String(owner).trim().toLowerCase()) return true;
  // Only names («Ola Nordmann»), starting with a household person's first
  // name: «Kari & Ola Felles» or «OLA» is a name someone chose
  const words = String(name).trim().split(/\s+/);
  return words.length >= 2 && words.every((w) => /^\p{Lu}[\p{Ll}'-]+$/u.test(w))
    && Store.people().some((p) => p.name && words[0].toLowerCase() === p.name.trim().split(/\s+/)[0].toLowerCase());
}
// A name for a bank account: its own, else its kind and last digits («BSU ··4521»)
function bankAccountName(name, owner, kind, number) {
  if (!isOwnerName(name, owner)) return String(name).trim();
  const label = bankKindLabel(kind);
  return number ? `${label} ··${String(number).slice(-4)}` : label;
}
// The type for an account from the bank: from its name, else savings for an
// unknown kind with nothing on it (BSU, old accounts), else spending
function bankAccountType(b) {
  if (b.credit) return "credit";
  const t = guessAccountType(b.name) || (/^(Skattetrekkskonto|Pensjonskonto)\b/.test(b.name) ? "savings" : null);
  if (t) return t;
  return /^Konto\b/.test(b.name) && !Number(b.balance) ? "savings" : "spending";
}

// [{ ext, number, name, balance, available, currency, owner }]
async function sb1Accounts() {
  const data = await sb1Api("accounts?includeCreditCardAccounts=true&includeBsuAccounts=true&includeCurrencyAccounts=true");
  return (data.accounts || []).map((a) => ({
    ext: a.key || a.id,
    number: String(a.accountNumber?.value ?? a.accountNumber ?? "").replace(/\D/g, ""),
    name: bankAccountName(a.name || a.description || "", a.owner?.name || "",
      [a.type, a.productType, a.accountType, a.productName, a.description].filter(Boolean).join(" "),
      String(a.accountNumber?.value ?? a.accountNumber ?? "").replace(/\D/g, "")),
    balance: Number(a.balance?.amount ?? a.balance),
    available: Number(a.availableBalance?.amount ?? a.availableBalance),
    currency: a.currencyCode || a.balance?.currencyCode || "NOK",
    owner: a.owner?.name || "",
    credit: /credit|kredit/i.test(a.type || "") || /mastercard|visa|kredittkort/i.test(a.name || ""),
  })).filter((a) => a.ext);
}

// What can be spent: the bank's «disponibelt», where card purchases that are
// reserved but not booked yet are taken off. A credit card's available amount
// is the unused credit, so there the balance (what is owed) is used.
function usableBalance(b) {
  if (!b.credit && Number.isFinite(b.available)) return b.available;
  return b.balance;
}

// SpareBank 1's dates come as milliseconds or as "2026-12-08…"
function sb1Date(v) {
  if (typeof v === "number") return isoDate(new Date(v));
  const s = String(v || "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

// All accounts in one call (the bank limits how often it may be asked)
// -> { [accountKey]: [{ id, date, text, amount, booked, from, to, ref }] }, the format of the CSV import
async function sb1Transactions(accountKeys, fromDate, toDate) {
  const q = new URLSearchParams({ fromDate, toDate, rowLimit: "2000" });
  for (const k of accountKeys) q.append("accountKey", k);
  const data = await sb1Api(`transactions?${q}`);
  const out = Object.fromEntries(accountKeys.map((k) => [k, []]));
  for (const t of data.transactions || []) {
    const k = accountKeys.length === 1 ? accountKeys[0] : t.accountKey;
    if (!out[k]) continue;
    const amount = Math.round(Number(t.amount?.amount ?? t.amount));
    const remote = String(t.remoteAccountNumber?.value ?? t.remoteAccountNumber ?? "").replace(/\D/g, "");
    out[k].push({
      id: String(t.id ?? ""),
      date: sb1Date(t.date ?? t.bookingDate ?? t.transactionDate),
      text: String(t.cleanedDescription || t.description || t.merchant?.name || "").trim(),
      amount,
      // Reserved card purchases change id when booked: taken when booked
      booked: !/pending|reserv/i.test(t.bookingStatus || ""),
      from: amount > 0 ? remote : "", to: amount < 0 ? remote : "",
      // kidOrMessage and melding may hold a KID (invoice.js looks for known ones in it)
      ref: Object.entries(t).filter(([key, v]) => /kid|message|melding|remittance|reference/i.test(key) && (typeof v === "string" || typeof v === "number"))
        .map(([, v]) => v).join(" "),
    });
  }
  for (const k of accountKeys) out[k] = out[k].filter((t) => t.id && t.date && t.amount);
  return out;
}

// ---- Revolut through Enable Banking ----
// Enable Banking signs every call with the app's key, which only the server
// has. The login (consent) lasts up to 180 days; then «Logg inn på nytt».

async function ebApi(path, { method = "GET", body } = {}) {
  const res = await bankFetch(`eb/${path}`, { method, body: body && JSON.stringify(body),
    headers: body ? { "Content-Type": "application/json" } : {} });
  if (res.status === 501) throw new BankError("Revolut er ikke satt opp på serveren ennå.", 501);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.message || data.error || data.detail || "";
    const expired = res.status === 401 || /expired|revoked|closed|invalid session/i.test(String(msg));
    throw new BankError(expired ? "Innloggingen i Revolut har gått ut. Logg inn på nytt."
      : `Enable Banking svarte ${res.status}${msg ? ` (${String(msg).slice(0, 80)})` : ""}.`, expired ? 401 : res.status);
  }
  return data;
}

// Revolut's entry: Norway first, else Lithuania (Revolut Bank UAB)
async function ebRevolut() {
  for (const country of ["NO", "LT"]) {
    const data = await ebApi(`aspsps?country=${country}&psu_type=personal`);
    const found = (data.aspsps || []).find((a) => /revolut/i.test(a.name || ""));
    if (found) return found;
  }
  throw new BankError("Fant ikke Revolut hos Enable Banking.");
}

async function ebStartLogin() {
  const aspsp = await ebRevolut();
  // In seconds (or days); the bank caps it anyway. An hour off for safety.
  const max = Number(aspsp.maximum_consent_validity) || 90 * 86400;
  const seconds = Math.min(max > 10000 ? max : max * 86400, 180 * 86400);
  const validUntil = new Date(Date.now() + seconds * 1000 - 3600e3).toISOString();
  const state = bankState();
  sessionStorage.setItem("draupnir-bank-provider", "eb");
  const data = await ebApi("auth", { method: "POST", body: { access: { valid_until: validUntil },
    aspsp: { name: aspsp.name, country: aspsp.country }, state, redirect_url: `${syncUrl()}/bank/eb/callback`, psu_type: "personal" } });
  if (!data.url) throw new BankError("Enable Banking ga ingen adresse å logge inn på.");
  location.href = data.url;
}

async function ebFinishLogin(code, state) {
  bankCheckState(state);
  const data = await ebApi("sessions", { method: "POST", body: { code } });
  if (!data.session_id) throw new BankError("Enable Banking ga ingen økt tilbake.");
  await BankVault.put("eb", {
    sessionId: data.session_id,
    validUntil: data.access?.valid_until || null,
    accounts: (data.accounts || []).filter((a) => a.uid).map((a) => ({ uid: a.uid, iban: a.account_id?.iban || "",
      name: a.name || a.product || a.details || "Revolut", currency: a.currency || "NOK" })),
    person: me || null,
    connectedAt: Date.now(),
  });
  if (data.access?.valid_until) localStorage.setItem("draupnir-bank-eb-until", data.access.valid_until);
}

async function ebConn() {
  const conn = await BankVault.get("eb");
  if (!conn?.sessionId) return null;
  if (conn.needsLogin || (conn.validUntil && Date.parse(conn.validUntil) < Date.now())) {
    throw new BankError("Innloggingen i Revolut har gått ut. Logg inn på nytt.", 401);
  }
  return conn;
}

async function ebCall(path) {
  try {
    return await ebApi(path);
  } catch (e) {
    if (e.status === 401) {
      const conn = await BankVault.get("eb");
      if (conn) await BankVault.put("eb", { ...conn, needsLogin: true });
    }
    throw e;
  }
}

// Booked or available, by the codes banks use (ISO 20022)
const EB_AVAILABLE = ["ITAV", "CLAV", "XPCD", "OPAV", "FWAV"];
const EB_BOOKED = ["CLBD", "ITBD", "OPBD", "XPCD", "OTHR", "INFO"];
function ebPick(balances, codes) {
  for (const code of codes) {
    const b = balances.find((x) => x.balance_type === code);
    if (b) return Number(b.balance_amount?.amount);
  }
  return NaN;
}

// Revolut names every account after its holder: «Revolut NOK», with the last
// digits of the IBAN when there are more in the same currency
function ebAccountName(a, currency, all) {
  if (!isOwnerName(a.name)) return a.name;
  const cur = currency || a.currency || "";
  const same = all.filter((x) => (x.currency || "") === (a.currency || "")).length > 1;
  return `Revolut${cur ? ` ${cur}` : ""}${same && a.iban ? ` ··${String(a.iban).slice(-4)}` : ""}`;
}

// The same shape as sb1Accounts()
async function ebAccounts() {
  const conn = await ebConn();
  if (!conn) throw new BankError("Revolut er ikke koblet til.");
  const out = [];
  for (const a of conn.accounts) {
    const data = await ebCall(`accounts/${a.uid}/balances`);
    const list = data.balances || [];
    const booked = ebPick(list, EB_BOOKED);
    const available = ebPick(list, EB_AVAILABLE);
    const currency = list[0]?.balance_amount?.currency || a.currency;
    out.push({ ext: a.uid, number: a.iban, name: ebAccountName(a, currency, conn.accounts), currency,
      balance: Number.isFinite(booked) ? booked : available, available, owner: "", credit: false });
  }
  return out;
}

async function ebTransactions(uid, fromDate, toDate) {
  const out = [];
  let key = null;
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ date_from: fromDate, date_to: toDate });
    if (key) q.set("continuation_key", key);
    const data = await ebCall(`accounts/${uid}/transactions?${q}`);
    for (const t of data.transactions || []) {
      const sign = t.credit_debit_indicator === "DBIT" ? -1 : 1;
      const cur = t.transaction_amount?.currency || "NOK";
      const amount = sign * Math.abs(Number(t.transaction_amount?.amount));
      const date = sb1Date(t.booking_date || t.value_date || t.transaction_date);
      const party = sign < 0 ? t.creditor?.name : t.debtor?.name;
      const text = String(party || (t.remittance_information || []).join(" ") || t.bank_transaction_code?.description || t.note || "").trim();
      const remote = String((sign < 0 ? t.creditor_account : t.debtor_account)?.iban || "").replace(/\s/g, "");
      out.push({
        // entry_reference is the stable key; mostly there when booked
        id: String(t.entry_reference || t.transaction_id || `${date}:${amount}:${text}`),
        date, text, amount: Math.round(bankToNok(cur, amount)),
        booked: (t.status || "BOOK") === "BOOK",
        from: sign > 0 ? remote : "", to: sign < 0 ? remote : "",
        ref: (t.remittance_information || []).join(" "),
      });
    }
    key = data.continuation_key;
    if (!key) break;
  }
  return out.filter((t) => t.date && t.amount);
}

// A euro account's figures in kroner, at today's rate (no card markup: the
// money is already in that currency)
function bankToNok(currency, amount) {
  if (!currency || currency === "NOK" || !Number.isFinite(amount)) return amount;
  const rate = typeof fxRate === "function" ? fxRate(currency) : null;
  return rate ? amount * rate : amount;
}

const BANK_PROVIDERS = {
  sb1: { name: "SpareBank 1", accounts: () => sb1Accounts(), transactions: (exts, from, to) => sb1Transactions(exts, from, to) },
  eb: { name: "Revolut", accounts: () => ebAccounts(), transactions: async (exts, from, to) => {
    const out = {};
    for (const ext of exts) out[ext] = await ebTransactions(ext, from, to);
    return out;
  } },
};
const bankErrorKey = (p) => (p === "sb1" ? "draupnir-bank-error" : `draupnir-bank-error-${p}`);

// ---- Which bank account feeds which app account (synced) ----

function bankFeed(accountId) {
  return Store.setting(`bankfeed:${accountId}`);
}

// ---- What the others in the household see, per account ----
// all: everything. private: purchases from the bank show only as a sum per
// item and month for the others (purchases.private_person). balance: only
// the balance is fetched, no transactions. Discretion, like private items:
// the shared database still holds the rows. Synced: bankshare:<account>.
const BANK_SHARES = { all: "Alt", private: "Private kjøp", balance: "Bare saldo" };
const BANK_SHARE_HINTS = {
  all: "De andre ser hvert kjøp fra banken.",
  private: "De andre ser bare summen per post og måned.",
  balance: "Bare saldoen hentes, ingen transaksjoner.",
};

function bankShare(accountId) {
  const v = Store.setting(`bankshare:${accountId}`);
  if (BANK_SHARES[v]) return v;
  // Someone's own account is private unless they say otherwise; a shared one isn't
  return Store.accounts().find((a) => a.id === accountId)?.person_id ? "private" : "all";
}
// Whose the account's purchases are when they're not for everyone
function bankShareOwner(accountId) {
  return bankFeed(accountId)?.person || Store.accounts().find((a) => a.id === accountId)?.person_id || null;
}
function bankPrivatePerson(accountId) {
  return bankShare(accountId) === "all" ? null : bankShareOwner(accountId);
}
// May this device see the account's transactions (pending ones too)?
function bankShareVisible(accountId) {
  const owner = bankShareOwner(accountId);
  return bankShare(accountId) === "all" || !owner || owner === (me || null);
}
// The choice on the account's row in Oppsett → Kontoer; only the owner changes it
function bankShareControl(account) {
  if (!featureOn("bankfeed") || !bankFeed(account.id)) return null;
  const owner = bankShareOwner(account.id);
  const mine = !owner || owner === (me || null);
  const share = bankShare(account.id);
  const sel = el("select", { class: "bank-share", "aria-label": `Hva de andre ser fra banken for ${account.name}`, disabled: mine ? null : true,
    title: mine ? "" : `Bare ${personName(owner)} kan endre dette`,
    onchange: (e) => { setBankShare(account, e.target.value); render(); } },
  ...Object.entries(BANK_SHARES).map(([v, t]) => el("option", { value: v, text: t })));
  sel.value = share;
  return el("div", { class: "bank-share-row" },
    el("span", { class: "muted small", text: "De andre ser fra banken:" }), sel,
    el("span", { class: "muted small bank-share-hint", text: BANK_SHARE_HINTS[share] }));
}

function setBankShare(account, share) {
  const label = `${account.name}: ${BANK_SHARES[share].toLowerCase()}`;
  Store.batch(label, () => {
    Store.setSetting(`bankshare:${account.id}`, share, label);
    // Purchases fetched earlier follow the choice
    Store.setBankPurchasesPrivate(account.id, share === "all" ? null : bankShareOwner(account.id), label);
  });
}
// The accounts this device fetches from a bank: the person's own, on the
// device that chose them or on any other device of theirs that is logged in to
// the bank (phone and PC both fetch; a transaction is only taken once). Before
// this, choosing accounts on one device made the other lose them.
function myFeeds(provider) {
  const here = bankConnectedHere(provider);
  return Store.accounts().map((a) => ({ account: a, feed: bankFeed(a.id) }))
    .filter(({ feed }) => feed && feed.provider === provider && feed.person === (me || null)
      && (feed.device === bankDeviceId() || here));
}
// Why this device fetches nothing from a bank, when accounts are chosen: they
// were chosen by someone else (or as another «Hvem er du»), or on another
// device while this one isn't logged in
function bankNoFeedsText(provider) {
  const all = Store.accounts().map((a) => bankFeed(a.id)).filter((f) => f && f.provider === provider);
  if (!all.length) return "Ingen kontoer valgt ennå.";
  const who = (id) => (id ? personName(id) : "ingen valgt");
  const other = all.filter((f) => f.person !== (me || null));
  if (other.length) {
    const names = [...new Set(other.map((f) => who(f.person)))].join(", ");
    return `Ingen kontoer valgt for «${who(me)}» på denne enheten. ${other.length} ${other.length === 1 ? "konto er" : "kontoer er"} valgt av «${names}»: er det deg, velg det under Oppsett → Personer → Hvem er du. Ellers trykker du «Velg kontoer».`;
  }
  return `${all.length} ${all.length === 1 ? "konto er" : "kontoer er"} valgt på en annen enhet. Logg inn i banken her for å hente dem også.`;
}
// Whether this device is logged in to a bank, kept from the last look in the
// vault (the vault itself can only be read asynchronously)
const bankConnectedKey = (p) => `draupnir-bank-connected:${p}`;
function bankConnectedHere(provider) {
  return localStorage.getItem(bankConnectedKey(provider)) === "1";
}
function noteBankConnected(provider, on) {
  if (on) localStorage.setItem(bankConnectedKey(provider), "1");
  else localStorage.removeItem(bankConnectedKey(provider));
}
async function readBankConnections() {
  const sb1 = await BankVault.get("sb1").catch(() => null);
  const eb = await BankVault.get("eb").catch(() => null);
  noteBankConnected("sb1", !!sb1?.refreshToken);
  noteBankConnected("eb", !!eb?.sessionId);
  return { sb1, eb };
}
// One device per person fetches; the id tells this phone from the same person's PC
function bankDeviceId() {
  let id = localStorage.getItem("draupnir-bank-device");
  if (!id) { id = crypto.randomUUID(); localStorage.setItem("draupnir-bank-device", id); }
  return id;
}

// Accounts that got the owner's name from the bank («Ola Nordmann») get the
// bank's kind instead («BSU ··4521»), and a type to match. A name given by
// hand is left alone.
function renameOwnerNamedAccounts(feeds, list) {
  const changes = [];
  for (const { account, feed } of feeds) {
    const b = list.find((x) => x.ext === feed.ext) || list.find((x) => x.number && x.number === feed.number);
    if (!b || !isOwnerName(account.name, b.owner) || isOwnerName(b.name, b.owner) || b.name === account.name) continue;
    const type = account.type === "spending" ? bankAccountType(b) : account.type;
    changes.push({ ...account, name: b.name, type });
  }
  if (!changes.length) return 0;
  Store.batch(`Navn på ${changes.length} ${changes.length === 1 ? "konto" : "kontoer"} fra banken`, () => {
    for (const a of changes) Store.saveAccount(a);
  });
  return changes.length;
}

// The app account already linked to this bank account: by the bank's id, else
// by the number it had (Revolut gives new ids on every connection, and cards
// and foreign accounts have no Norwegian number to match on)
function linkedAccountFor(provider, b) {
  const feeds = Store.accounts().map((a) => ({ a, f: bankFeed(a.id) })).filter(({ f }) => f && (f.provider || provider) === provider);
  return feeds.find(({ f }) => f.ext === b.ext)?.a
    || (b.number ? feeds.find(({ f }) => f.number && f.number === b.number)?.a : null)
    || null;
}

// Link the bank's accounts to the app's: by account number, else a new account
// (type from its name). Returns how many were linked.
function linkBankAccounts(provider, list, choices = null) {
  let n = 0;
  Store.batch("Koblet kontoer til banken", () => {
    for (const b of list) {
      const choice = choices ? choices.get(b.ext) : undefined;
      if (choice === "") continue; // «Ikke hent»
      // The same account as before: by number, else (cards and foreign
      // accounts have no Norwegian number) by the bank's id for it
      let account = choice ? Store.accounts().find((a) => a.id === choice)
        : Store.accounts().find((a) => a.number && a.number === b.number) || linkedAccountFor(provider, b);
      if (!account && (choice === "new" || !choices)) {
        const id = Store.saveAccount({ name: b.name || b.number, number: validAccountNumber(b.number) ? b.number : null,
          type: bankAccountType(b), sort: Store.accounts().length, person_id: me || null });
        account = Store.accounts().find((a) => a.id === id);
      }
      if (!account) continue;
      Store.setSetting(`bankfeed:${account.id}`, { provider, ext: b.ext, number: b.number, person: me || null, device: bankDeviceId() });
      n++;
    }
  });
  return n;
}

// ---- Fetching ----

let bankBusy = null;
async function bankRefresh({ force = false } = {}) {
  if (!featureOn("bankfeed")) return null;
  const last = Number(localStorage.getItem("draupnir-bank-fetched") || 0);
  const tried = Number(localStorage.getItem("draupnir-bank-tried") || 0);
  if (!force && (Date.now() - last < BANK_FETCH_EVERY || Date.now() - tried < BANK_WAIT_DEFAULT)) return null;
  await readBankConnections();
  // What a locked account has taken is sealed here (seal.js): it waits for the password
  const byProvider = Object.keys(BANK_PROVIDERS).map((p) => [p, myFeeds(p).filter(({ account }) => !bankSeenLocked(account.id))])
    .filter(([, f]) => f.length);
  if (!byProvider.length) return null;
  if (bankBusy) return bankBusy;
  bankBusy = (async () => {
    const result = { balances: 0, auto: 0, pending: 0, error: null, fresh: [] };
    // (transactions are fetched per bank, then logged together below)
    const errors = [];
    const sorted = [];
    for (const [p, feeds] of byProvider) {
      try {
        const list = await BANK_PROVIDERS[p].accounts();
        const today = isoDate(new Date());
        renameOwnerNamedAccounts(feeds, list);
        Store.batch("Saldo fra banken", () => {
          for (const { account, feed } of feeds) {
            const b = list.find((x) => x.ext === feed.ext) || list.find((x) => x.number && x.number === feed.number);
            if (!b) continue;
            const amount = bankToNok(b.currency, usableBalance(b));
            const booked = bankToNok(b.currency, b.balance);
            if (!Number.isFinite(amount)) continue;
            Store.setSetting(`balance:${account.id}`, { amount: Math.round(amount), date: today, at: Store.stamp(),
              source: "bank", fetched: Date.now(), ...(amount !== booked && Number.isFinite(booked) ? { booked: Math.round(booked) } : {}) });
            result.balances++;
          }
        });
        // «Bare saldo»: no transactions
        const withTx = feeds.filter(({ account }) => bankShare(account.id) !== "balance");
        if (withTx.length) sorted.push(...await bankFetchTransactions(withTx, BANK_PROVIDERS[p]));
        localStorage.removeItem(bankErrorKey(p));
      } catch (e) {
        errors.push(e.message);
        localStorage.setItem(bankErrorKey(p), e.message);
        console.warn(`bank ${p}:`, e.message);
      }
    }
    // All banks' transactions in one step, so «Angre» takes them all
    result.fresh = sorted.filter((s) => s.auto.length).map((s) => ({ accountId: s.account.id, fresh: s.fresh }));
    Store.batch("Transaksjoner fra banken", () => {
      for (const s of sorted) {
        if (!s.changed) continue;
        bankApply(s.account, s.next, [...s.auto, ...s.retouch], { label: "Transaksjoner fra banken" });
        result.auto += s.auto.length;
        result.pending += s.pending;
      }
    });
    // One bank failing doesn't stop the other; tried again at the next opening
    if (errors.length < byProvider.length) localStorage.setItem("draupnir-bank-fetched", String(Date.now()));
    localStorage.setItem("draupnir-bank-tried", String(Date.now()));
    result.error = errors.join(" ") || null;
    bankBusy = null;
    render();
    if (result.auto) {
      showToast(`${result.auto} ${result.auto === 1 ? "transaksjon" : "transaksjoner"} ført fra banken`, () => bankUndoAuto(result.fresh));
    }
    return result;
  })();
  return bankBusy;
}

// ---- Transactions ----
// Each transaction is taken once: what became of it is remembered (synced,
// bankseen:<account>, 120 days), so a second fetch or the other phone doesn't
// count it again. Values: an item id, "" ignored, "?" waiting for approval,
// "m" micro-saving, "t" between own accounts, "r" already logged from a receipt,
// "f" money given to or back from someone who shops for you (advance.js; `f`: its id).

const BANK_SEEN_DAYS = 120;
const BANK_NOT_ITEM = new Set(["", "?", "m", "t", "r", "f"]);

function bankSeenLocked(accountId) {
  return queryAll(Store.db, "SELECT 1 FROM settings WHERE id = ? AND sealed IS NOT NULL", [`bankseen:${accountId}`]).length > 0;
}

// A locked account's is sealed ("{}" until the password is given): read as
// empty, and never written over (bankSeenLocked)
function bankSeen(accountId) {
  const seen = Store.setting(`bankseen:${accountId}`);
  return seen && seen.tx && typeof seen.tx === "object" ? seen : { since: seen?.since || null, tx: {} };
}

// Where fetching starts the first time: this month, but not before what a CSV
// import has covered already
function bankFirstDay() {
  const first = `${todayYm()}-01`;
  const upto = Store.setting("last_import")?.csvUpto;
  return upto && addDays(upto, 1) > first ? addDays(upto, 1) : first;
}

// A bill money can come back to (a refund, Norgespris): not everyday
// spending, which is the sum of its purchases
function refundableItem(item) {
  return item.kind === "expense" && itemMode(item) !== "spending" && !item.interval_days;
}
// The item may take the transaction: money in on income or back on a bill,
// money out on an expense
function itemFitsTx(item, tx) {
  return tx.amount > 0 ? item.kind === "income" || refundableItem(item) : item.kind === "expense";
}

// Only a learned rule is sure enough to log a transaction without asking
function bankRuleItem(tx, items, rules, accountId = "") {
  return ruleItemFor(tx, items, rules, accountId)?.id || "";
}

// New transactions sorted: -> { next (bankseen), auto: [tx ids], pending }
// The same transaction, whatever id the bank gave it this time
const bankTxSig = (date, amount, text) => `${date}|${amount}|${String(text || "").slice(0, 80)}`;

// Entries taken twice under different ids (the bank gave a transaction a new
// id on a later fetch): beyond as many as this fetch has, the extra ones go,
// those waiting for approval first. -> [the entries that were logged and went]
function bankDropDoubles(tx, txs, since, from = since, moved = { n: 0 }) {
  const fetched = new Map();
  for (const t of txs) if (t.booked && t.date >= since) fetched.set(bankTxSig(t.date, t.amount, t.text), (fetched.get(bankTxSig(t.date, t.amount, t.text)) || 0) + 1);
  const bySig = new Map();
  for (const [id, e] of Object.entries(tx)) {
    const sig = bankTxSig(e.d, e.a, e.t);
    if (fetched.has(sig)) bySig.set(sig, [...(bySig.get(sig) || []), id]);
  }
  const dropped = [];
  // Ids the bank still uses are kept; then logged ones before waiting ones
  const current = new Set(txs.map((t) => t.id));
  for (const [sig, ids] of bySig) {
    const extra = ids.length - fetched.get(sig);
    if (extra <= 0) continue;
    const order = [...ids].sort((a, b) => (current.has(a) - current.has(b)) || ((tx[a].s !== "?") - (tx[b].s !== "?")));
    for (const id of order.slice(0, extra)) { dropped.push(tx[id]); delete tx[id]; }
  }
  // An id the bank no longer gives, inside the fetched period, while it gives
  // one of the same amount within three days: the same transaction, moved to
  // a new id and often a new date or text. What it became stays with the
  // current one if that is still waiting.
  const byId = new Map(txs.filter((t) => t.booked).map((t) => [t.id, t]));
  for (const [id, e] of Object.entries(tx).sort(([, a], [, b]) => (a.s === "?") - (b.s === "?"))) {
    if (current.has(id) || e.d < from) continue;
    // An untaken one first, then the nearest day and the same text
    const twin = [...byId.values()].filter((t) => t.amount === e.a && Math.abs(daysBetween(t.date, e.d)) <= 3 && t.date >= since)
      .sort((a, b) => (!!tx[a.id] - !!tx[b.id]) || (Math.abs(daysBetween(a.date, e.d)) - Math.abs(daysBetween(b.date, e.d)))
        || ((a.text.slice(0, 80) !== e.t) - (b.text.slice(0, 80) !== e.t)))[0];
    if (!twin) continue;
    const kept = tx[twin.id];
    delete tx[id];
    // Not taken yet under the new id: moved there as it is
    if (!kept) { tx[twin.id] = { ...e, d: twin.date, t: twin.text.slice(0, 80) }; moved.n++; continue; }
    if (kept.s === "?" && e.s !== "?") tx[twin.id] = { ...kept, s: e.s, ...(e.f ? { f: e.f } : {}) };
    dropped.push(e);
  }
  return dropped;
}

function bankSort(account, txs, from = null) {
  const seen = bankSeen(account.id);
  const since = seen.since || bankFirstDay();
  const tx = { ...seen.tx };
  from = from && from > since ? from : since;
  const moved = { n: 0 };
  const dropped = bankDropDoubles(tx, txs, since, from, moved);
  // Each transaction of this fetch: how many there are, and how many are taken
  const count = new Map();
  for (const t of txs) if (t.booked && t.date >= since) count.set(bankTxSig(t.date, t.amount, t.text), (count.get(bankTxSig(t.date, t.amount, t.text)) || 0) + 1);
  const taken = new Map();
  for (const e of Object.values(tx)) taken.set(bankTxSig(e.d, e.a, e.t), (taken.get(bankTxSig(e.d, e.a, e.t)) || 0) + 1);
  const items = choosableItems();
  const rules = Store.importRules();
  const own = new Set(Store.accounts().map((a) => a.number).filter(Boolean));
  const used = new Set();
  const kids = typeof invoiceKids === "function" ? invoiceKids() : new Set();
  const auto = [];
  const fresh = {};
  let pending = 0;
  const advances = typeof openAdvances === "function" ? openAdvances() : [];
  for (const t of [...txs].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!t.booked || tx[t.id] || t.date < since) continue;
    // Taken already under another id
    const sig = bankTxSig(t.date, t.amount, t.text);
    if ((taken.get(sig) || 0) >= (count.get(sig) || 0)) continue;
    taken.set(sig, (taken.get(sig) || 0) + 1);
    let s = "?";
    let f = null;
    const advance = advances.length ? advanceForTx(t, advances) : null;
    if (typeof isMicroSaveTx === "function" && isMicroSaveTx(t)) s = "m";
    else if (isOwnTransfer(t, own, account.number || "")) s = "t";
    else if (advance) {
      s = "f";
      f = advance.id;
      // Taken: a second transaction this round doesn't get the same one
      if (t.amount < 0) advance.tx_id = t.id;
      else { const x = advances.find((a) => a.adv === advance); if (x) x.rest -= t.amount; }
    } else {
      const logged = typeof matchingPurchase === "function" ? matchingPurchase(t, used) : null;
      // A payment that pays stored invoices exactly goes on their bill
      const billed = !logged && typeof invoiceItemForTx === "function" ? invoiceItemForTx(t, kids) : null;
      if (logged) { used.add(logged.id); s = "r"; }
      else s = billed || bankRuleItem(t, items, rules, account.id) || "?";
    }
    // r, k: account number and KID, to link a payment to invoices when it is logged
    const r = typeof txCounterparty === "function" ? txCounterparty(t) : null;
    const k = typeof txKid === "function" ? txKid(t, kids) : null;
    tx[t.id] = fresh[t.id] = { d: t.date, a: t.amount, t: t.text.slice(0, 80), s, ...(f ? { f } : {}), ...(r ? { r } : {}), ...(k ? { k } : {}) };
    if (!BANK_NOT_ITEM.has(s)) auto.push(t.id);
    else if (s === "?") pending++;
  }
  const cut = addDays(isoDate(new Date()), -BANK_SEEN_DAYS);
  let pruned = false;
  for (const [id, e] of Object.entries(tx)) if (e.d < cut) { delete tx[id]; pruned = true; }
  const changed = !seen.since || pruned || dropped.length > 0 || moved.n > 0 || Object.keys(fresh).length > 0;
  // A logged double that went: what is left of its item that month is worked out again
  const retouch = [];
  for (const e of dropped.filter((x) => !BANK_NOT_ITEM.has(x.s))) {
    const same = Object.entries(tx).find(([, x]) => x.s === e.s && x.d.slice(0, 7) === e.d.slice(0, 7));
    if (same && !retouch.includes(same[0])) retouch.push(same[0]);
  }
  return { next: { since, tx }, auto, pending, fresh, changed, retouch, dropped: dropped.length };
}

// Log the transactions in `ids` (already in `next`). A bill's month is the sum
// of all its transactions that month, so the earlier ones are counted again
// with the new; purchases keep their ids and aren't doubled.
function bankApply(account, next, ids, opts = {}) {
  const touched = new Set();
  for (const id of ids) {
    const e = next.tx[id];
    if (e && !BANK_NOT_ITEM.has(e.s)) touched.add(`${e.s}|${e.d.slice(0, 7)}`);
  }
  const choices = Object.values(next.tx).filter((e) => touched.has(`${e.s}|${e.d.slice(0, 7)}`))
    .map((e) => ({ tx: { date: e.d, amount: e.a, text: e.t, counterparty: e.r || null, kid: e.k || null }, itemId: e.s }));
  Store.setSetting(`bankseen:${account.id}`, next);
  if (typeof syncAdvanceTxs === "function") syncAdvanceTxs(account.id, next.tx);
  return choices.length ? applyBankImport(choices, { accountId: account.id, privatePerson: bankPrivatePerson(account.id), feed: true, ...opts }) : 0;
}

async function bankFetchTransactions(feeds, provider) {
  const today = isoDate(new Date());
  // Five weeks back at most: older ones were taken by an earlier fetch
  const froms = feeds.map(({ account }) => {
    const since = bankSeen(account.id).since || bankFirstDay();
    return since > addDays(today, -35) ? since : addDays(today, -35);
  });
  const from = froms.reduce((a, b) => (a < b ? a : b));
  const byExt = await provider.transactions(feeds.map(({ feed }) => feed.ext), from, today);
  return feeds.map(({ account, feed }, i) =>
    ({ account, ...bankSort(account, (byExt[feed.ext] || []).filter((t) => t.date >= froms[i]), froms[i]) }));
}

// «Angre» on what was logged by itself: undone, but the transactions stay
// taken, the logged ones waiting for approval instead (else the next fetch
// would log them again)
function bankUndoAuto(list) {
  undoSteps(1);
  Store.batch("Til godkjenning", () => {
    for (const { accountId, fresh } of list) {
      if (bankSeenLocked(accountId)) continue;
      const seen = bankSeen(accountId);
      const tx = { ...seen.tx };
      for (const [id, e] of Object.entries(fresh)) tx[id] = BANK_NOT_ITEM.has(e.s) ? e : { ...e, s: "?" };
      Store.setSetting(`bankseen:${accountId}`, { since: seen.since || bankFirstDay(), tx });
    }
  });
  render();
}

function bankPending(accountId) {
  return Object.entries(bankSeen(accountId).tx).filter(([, e]) => e.s === "?")
    .map(([id, e]) => ({ id, date: e.d, amount: e.a, text: e.t, from: "", to: "" }));
}

// Waiting rows that look like one transaction taken several times: the same
// amount within three days and a word of the text in common. -> the ids of
// all but one of each such group. Removing one by mistake is undone by the
// next fetch: an id the bank still gives is taken again.
const BANK_NOISE_WORDS = new Set(["kurs", "nok", "eur", "usd", "dato", "varekjøp", "visa", "betaling", "overføring", "nettgiro", "avtalegiro", "efaktura"]);
function bankTextWords(text) {
  return new Set((String(text || "").toLowerCase().match(/\p{L}{4,}/gu) || []).filter((w) => !BANK_NOISE_WORDS.has(w)));
}
function bankLikelyDoubles(accountId) {
  const rows = bankPending(accountId).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const groups = [];
  for (const r of rows) {
    const words = bankTextWords(r.text);
    const same = (k) => k.amount === r.amount && Math.abs(daysBetween(k.date, r.date)) <= 3
      && (k.text === r.text || [...bankTextWords(k.text)].some((w) => words.has(w)));
    const g = groups.find((x) => x.some(same));
    if (g) g.push(r); else groups.push([r]);
  }
  return groups.filter((g) => g.length > 1).flatMap((g) => g.slice(1).map((r) => r.id));
}

function bankDropPending(accountId, ids) {
  if (bankSeenLocked(accountId)) return 0;
  const seen = bankSeen(accountId);
  const tx = { ...seen.tx };
  let n = 0;
  for (const id of ids) if (tx[id]?.s === "?") { delete tx[id]; n++; }
  if (n) Store.setSetting(`bankseen:${accountId}`, { since: seen.since || bankFirstDay(), tx }, "Fjern duplikater");
  return n;
}

// «Til godkjenning»: the import dialog with the waiting transactions
function openBankReview(accountId) {
  if (!bankShareVisible(accountId)) return;
  const txs = bankPending(accountId);
  if (!txs.length) return;
  importFeed = { accountId, ids: txs.map((t) => t.id) };
  importFileName = "";
  openImportTxs(txs, accountId);
}

// From the dialog: what each row became; rows without an item are ignored
function bankApplyReviewed(accountId, rows, opts) {
  const account = Store.accounts().find((a) => a.id === accountId);
  if (!account || bankSeenLocked(accountId)) return 0;
  const seen = bankSeen(accountId);
  const tx = { ...seen.tx };
  const ids = [];
  for (const r of rows) {
    const id = r.tx.id;
    if (!tx[id]) continue;
    // An advance: a new one is made here, so the entry can name it
    if (r.itemId?.startsWith("adv:")) {
      const t = { date: tx[id].d, amount: tx[id].a, text: tx[id].t, counterparty: tx[id].r || null };
      const f = r.itemId === "adv:new" ? linkAdvanceTx("new", t, id, accountId, r.advanceName || "") : r.itemId.slice(4);
      tx[id] = { ...tx[id], s: "f", f };
      ids.push(id);
      continue;
    }
    const s = r.itemId || (r.logged ? "r" : r.micro ? "m" : r.internal ? "t" : "");
    tx[id] = { ...tx[id], s };
    ids.push(id);
  }
  let n = 0;
  Store.batch(`Godkjent fra banken (${rows.filter((r) => r.itemId).length})`, () => {
    n = bankApply(account, { ...seen, tx }, ids, { ...opts, label: "Godkjent fra banken" });
    // The choices teach the rules, so the same shop is logged by itself next time
    for (const r of rows) learnImportRule(r.tx, r.itemId, accountId, bankPrivatePerson(accountId));
  });
  return n;
}

// For «Snart»: what waits, per account, and a login that has run out
function bankReminders() {
  if (!featureOn("bankfeed")) return [];
  const out = [];
  for (const a of Store.accounts()) {
    if (!bankFeed(a.id) || bankShare(a.id) === "balance" || !bankShareVisible(a.id)) continue;
    const n = bankPending(a.id).length;
    if (n) out.push({ kind: "bank", bankReview: a.id, text: `${n} ${n === 1 ? "transaksjon" : "transaksjoner"} fra ${a.name} til godkjenning`,
      meta: "Velg post én gang, så føres de samme av seg selv senere" });
  }
  // Revolut's login runs out after a while: a week's notice
  const until = localStorage.getItem("draupnir-bank-eb-until");
  if (until && myFeeds("eb").length) {
    const days = daysBetween(isoDate(new Date()), until.slice(0, 10));
    if (days >= 0 && days <= 7) out.push({ kind: "bank", bankLogin: true, text: `Revolut-innloggingen går ut ${relDay(until.slice(0, 10), isoDate(new Date()))}`,
      meta: "Logg inn på nytt under Bankkobling, så fortsetter hentingen" });
  }
  for (const p of Object.keys(BANK_PROVIDERS)) {
    const err = localStorage.getItem(bankErrorKey(p));
    if (err && /Logg inn/.test(err) && myFeeds(p).length) {
      out.push({ kind: "bank", bankLogin: true, text: `Logg inn i ${BANK_PROVIDERS[p].name} på nytt`, meta: "Banken henter ikke før du har logget inn" });
    }
  }
  return out;
}

// ---- Oppsett → Bankkobling ----

let bankLinking = null; // { list, choices } while choosing accounts

async function renderBank() {
  const box = document.getElementById("bankBox");
  if (!box) return;
  const card = document.getElementById("bankCard");
  card.hidden = !featureOn("bankfeed");
  if (card.hidden) return;
  if (!householdState() || !syncUrl()) {
    box.replaceChildren(el("p", { class: "muted small", text: "Bankkobling går gjennom husstanden. Lag eller bli med i en husstand under Data og synk først." }));
    return;
  }
  if (bankLinking) { box.replaceChildren(bankLinkForm()); return; }
  const { sb1, eb } = await readBankConnections();
  const at = Number(localStorage.getItem("draupnir-bank-fetched") || 0);
  box.replaceChildren(
    sb1?.refreshToken ? bankStatus("sb1", sb1.needsLogin, () => sb1StartLogin(sb1)) : sb1SetupForm(sb1),
    el("div", { class: "bank-provider", id: "bankRevolut" },
      eb?.sessionId ? bankStatus("eb", eb.needsLogin || (eb.validUntil && Date.parse(eb.validUntil) < Date.now()), bankRun(ebStartLogin), eb.validUntil)
        : ebSetup()),
    at ? el("p", { class: "muted small", text: `Sist hentet ${new Date(at).toLocaleString("nb-NO", { dateStyle: "short", timeStyle: "short" })}.` }) : "",
    bankCanFetch() ? el("button", { type: "button", class: "btn-ghost", id: "bankFetchBtn", text: "Hent nå",
      onclick: (e) => bankFetchNow(e.currentTarget) }) : "");
}

// This device fetches from a bank
function bankCanFetch() {
  return typeof featureOn === "function" && featureOn("bankfeed") && (myFeeds("sb1").length > 0 || myFeeds("eb").length > 0);
}
// «hentet 14:32», «hentet i går 09:10», «hentet 3.12.»
function bankFetchedText() {
  const at = Number(localStorage.getItem("draupnir-bank-fetched") || 0);
  if (!at) return "ikke hentet ennå";
  const d = new Date(at);
  const time = d.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
  const days = daysBetween(isoDate(d), isoDate(new Date()));
  return days <= 0 ? `hentet ${time}` : days === 1 ? `hentet i går ${time}` : `hentet ${shortDate(isoDate(d))}`;
}
// «Hent nå», from Oppsett or Oversikt: balances and transactions, the
// result or the error as a message
async function bankFetchNow(btn) {
  if (btn) { btn.disabled = true; btn.dataset.text = btn.textContent; btn.textContent = "Henter …"; }
  try {
    const r = await bankRefresh({ force: true });
    if (!r) showToast("Henter allerede, eller ingen kontoer å hente");
    else if (r.error) showToast(r.error);
    else {
      const parts = [`saldo for ${r.balances} ${r.balances === 1 ? "konto" : "kontoer"}`];
      if (r.pending) parts.push(`${r.pending} til godkjenning`);
      showToast(`Hentet ${parts.join(" · ")}`);
    }
  } finally {
    if (btn?.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.text; }
    renderBank();
    render();
  }
}

// A button whose action may fail: the message instead of a broken page
function bankRun(fn) {
  return async () => {
    try { await fn(); } catch (e) { alert(e.message); }
  };
}

// One connected bank: what it fetches, its error, log in again, choose accounts, disconnect
function bankStatus(p, expired, relogin, validUntil = null) {
  const name = BANK_PROVIDERS[p].name;
  const feeds = myFeeds(p);
  const err = localStorage.getItem(bankErrorKey(p));
  const until = validUntil && !expired ? ` Innloggingen varer til ${shortDate(validUntil.slice(0, 10)).replace(/\.$/, "")}.` : "";
  return el("div", { class: "bank-provider", "data-provider": p },
    el("p", { class: "small" }, el("strong", { text: name }),
      ` · koblet til${expired ? ", men innloggingen har gått ut" : ""}. `,
      feeds.length ? `Henter ${feeds.map((f) => f.account.name).sort(nbCompare).join(", ")}.` : bankNoFeedsText(p), until),
    err ? el("p", { class: "bad-text small", text: err }) : null,
    el("div", { class: "footer-actions" },
      expired || err?.includes("Logg inn")
        ? el("button", { type: "button", class: "btn-primary", text: "Logg inn på nytt", onclick: relogin }) : null,
      el("button", { type: "button", class: "btn-ghost", text: "Velg kontoer", onclick: () => startBankLinking(p) }),
      el("button", { type: "button", class: "btn-danger", text: "Koble fra", onclick: async () => {
        if (!confirm(`Koble ${name} fra denne enheten? Saldo og det som er hentet, blir liggende.`)) return;
        if (p === "eb") {
          const conn = await BankVault.get("eb");
          if (conn?.sessionId) await bankFetch(`eb/sessions/${conn.sessionId}`, { method: "DELETE" }).catch(() => {});
        }
        // Only what this device chose: another device of yours keeps fetching
        const chosenHere = myFeeds(p).filter(({ feed }) => feed.device === bankDeviceId());
        await BankVault.remove(p);
        noteBankConnected(p, false);
        localStorage.removeItem(bankErrorKey(p));
        Store.batch("Koblet fra banken", () => {
          for (const { account } of chosenHere) Store.setSetting(`bankfeed:${account.id}`, null);
        });
        render();
      } })));
}

function ebSetup() {
  return el("div", { class: "bank-setup" },
    el("p", { class: "small" }, "Hent saldo og transaksjoner fra ", el("strong", { text: "Revolut" }),
      " gjennom Enable Banking. Du logger inn i Revolut-appen, og innloggingen varer i opptil 180 dager."),
    el("button", { type: "button", class: "btn-primary", id: "ebLoginBtn", text: "Koble til Revolut", onclick: bankRun(ebStartLogin) }));
}

function sb1SetupForm(conn) {
  const id = el("input", { type: "text", id: "sb1ClientId", autocomplete: "off", value: conn?.clientId || "", placeholder: "Client ID" });
  const secret = el("input", { type: "password", id: "sb1ClientSecret", autocomplete: "off", value: conn?.clientSecret || "", placeholder: "Client secret" });
  const bank = el("input", { type: "text", id: "sb1FinInst", autocomplete: "off", value: conn?.finInst || SB1_DEFAULT_BANK, placeholder: SB1_DEFAULT_BANK });
  // The portal's own login link holds both the client id and the bank
  const link = el("input", { type: "url", id: "sb1Link", autocomplete: "off", placeholder: "https://api.sparebank1.no/oauth/authorize?…",
    oninput: () => {
      try {
        const u = new URL(link.value.trim());
        if (u.searchParams.get("client_id")) id.value = cleanId(u.searchParams.get("client_id"));
        if (u.searchParams.get("finInst")) bank.value = cleanId(u.searchParams.get("finInst"));
      } catch { /* not a whole address yet */ }
    } });
  const paste = el("input", { type: "text", id: "sb1Paste", autocomplete: "off", placeholder: "Lim inn adressen du endte på" });
  const settings = () => ({ ...(conn || {}), clientId: id.value.trim(), clientSecret: secret.value.trim(), finInst: bank.value.trim() || null });
  return el("div", { class: "bank-setup" },
    el("p", { class: "small" }, "Hent saldo fra ", el("strong", { text: "SpareBank 1" }), " automatisk. Du trenger en egen ",
      el("a", { href: "https://developer.sparebank1.no/", target: "_blank", rel: "noopener", text: "Personlig klient" }),
      " (gratis). Lag den med denne adressen som redirect URI:"),
    el("p", {}, el("code", { class: "bank-redirect", text: bankRedirectUri(conn) })),
    el("div", { class: "field" }, el("label", { for: "sb1Link", text: "Innloggingslenken fra portalen (valgfri)" }), link,
      el("p", { class: "muted small", text: "Fyller ut client id og bank for deg." })),
    el("div", { class: "field" }, el("label", { for: "sb1ClientId", text: "Client ID" }), id),
    el("div", { class: "field" }, el("label", { for: "sb1ClientSecret", text: "Client secret" }), secret),
    el("div", { class: "field" }, el("label", { for: "sb1FinInst", text: "Bank (finInst)" }), bank,
      el("p", { class: "muted small", text: "fid-ostlandet er SpareBank 1 Østlandet. Står i lenken fra portalen." })),
    el("p", { class: "muted small", text: "Lagres kryptert bare på denne enheten. Hver person bruker sin egen." }),
    el("button", { type: "button", class: "btn-primary", id: "sb1LoginBtn", text: "Logg inn med BankID", onclick: () => {
      if (!cleanId(id.value) || !cleanSecret(secret.value)) { (cleanId(id.value) ? secret : id).focus(); return; }
      sb1StartLogin(settings());
    } }),
    el("details", { class: "bank-paste" },
      el("summary", { text: "Godtok ikke banken adressen over?" }),
      el("p", { class: "muted small", text: "Bruk http://localhost:12345/callback som redirect URI i stedet. Etter innloggingen havner du på en side som ikke virker: kopier adressen derfra og lim den inn her." }),
      el("div", { class: "footer-actions" },
        el("button", { type: "button", class: "btn-ghost", text: "Bruk localhost", onclick: async () => {
          await BankVault.put("sb1", { ...settings(), redirectUri: "http://localhost:12345/callback" });
          renderBank();
        } })),
      paste,
      el("button", { type: "button", class: "btn-ghost", text: "Fullfør innloggingen", onclick: async () => {
        try {
          const u = new URL(paste.value.trim());
          await sb1FinishLogin(u.searchParams.get("code"), u.searchParams.get("state"));
          await startBankLinking();
        } catch (e) { alert(e.message || "Det ser ikke ut som adressen fra innloggingen."); }
      } })));
}

async function startBankLinking(provider = "sb1") {
  try {
    const list = await BANK_PROVIDERS[provider].accounts();
    const choices = new Map();
    for (const b of list) {
      const feedOwner = linkedAccountFor(provider, b);
      const byNumber = Store.accounts().find((a) => a.number && a.number === b.number);
      choices.set(b.ext, (feedOwner || byNumber)?.id || "");
    }
    bankLinking = { provider, list, choices };
  } catch (e) {
    alert(e.message);
  }
  renderBank();
}

function bankLinkForm() {
  const { provider, list, choices } = bankLinking;
  return el("div", { class: "bank-link" },
    el("p", { class: "small" }, el("strong", { text: BANK_PROVIDERS[provider].name }),
      ": hvilke kontoer skal hentes? Kontoer med samme kontonummer er valgt allerede."),
    ...[...list].sort((x, y) => nbCompare(x.name || x.number, y.name || y.number)).map((b) => {
      const taken = Store.accounts().find((a) => { const f = bankFeed(a.id); return f && f.ext === b.ext && f.person !== (me || null); });
      return el("div", { class: "bank-link-row" },
        el("span", { class: "row-text" }, el("span", { class: "row-name", text: b.name || b.number }),
          el("span", { class: "row-meta", text: [validAccountNumber(b.number) ? formatAccountNumber(b.number) : b.number || "",
            Number.isFinite(usableBalance(b)) ? (b.currency && b.currency !== "NOK" ? `${roundFx(usableBalance(b))} ${b.currency} ≈ ${kr(bankToNok(b.currency, usableBalance(b)))}` : kr(usableBalance(b))) : "",
            taken ? `hentes allerede av ${Store.people().find((p) => p.id === bankFeed(taken.id).person)?.name || "en annen enhet"}` : ""].filter(Boolean).join(" · ") })),
        el("select", { "aria-label": `Konto i appen for ${b.name}`, onchange: (e) => choices.set(b.ext, e.target.value) },
          el("option", { value: "", text: "Ikke hent", selected: choices.get(b.ext) === "" || null }),
          ...Store.accounts().map((a) => el("option", { value: a.id, text: accountLabel(a), selected: choices.get(b.ext) === a.id || null })),
          el("option", { value: "new", text: "Ny konto i appen", selected: choices.get(b.ext) === "new" || null })));
    }),
    el("div", { class: "footer-actions" },
      el("button", { type: "button", class: "btn-primary", id: "bankLinkSave", text: "Lagre og hent", onclick: async () => {
        const mark = Store.history[0];
        const n = linkBankAccounts(provider, list, choices);
        bankLinking = null;
        const r = await bankRefresh({ force: true });
        // Linking, balances and transactions are separate steps; «Angre» takes them all
        const steps = Store.history.indexOf(mark) < 0 ? 1 : Store.history.indexOf(mark);
        const got = r && !r.error ? [" · saldo hentet", r.auto ? ` · ${r.auto} ført` : "", r.pending ? ` · ${r.pending} til godkjenning` : ""].join("") : "";
        showToast(`${n} ${n === 1 ? "konto" : "kontoer"} koblet${got}`, () => undoSteps(steps));
        renderBank();
      } }),
      el("button", { type: "button", class: "btn-ghost", text: "Avbryt", onclick: () => { bankLinking = null; renderBank(); } })));
}

// The bank sent the browser back: #state=…&sb1code=…
async function bankHashLogin() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const provider = hash.get("ebcode") ? "eb" : hash.get("sb1code") ? "sb1" : sessionStorage.getItem("draupnir-bank-provider") || "sb1";
  const code = hash.get(`${provider}code`);
  const error = hash.get("error");
  if (!code && !error) return;
  history.replaceState(null, "", location.href.replace(/#.*/, ""));
  sessionStorage.removeItem("draupnir-bank-provider");
  if (error) { alert(`${BANK_PROVIDERS[provider].name}: ${hash.get("error_description") || error}`); return; }
  try {
    if (provider === "eb") await ebFinishLogin(code, hash.get("state"));
    else await sb1FinishLogin(code, hash.get("state"));
    localStorage.removeItem(bankErrorKey(provider));
    setTab("settings");
    document.getElementById("bankCard")?.classList.remove("folded");
    await startBankLinking(provider);
  } catch (e) {
    alert(e.message);
  }
}

function initBank() {
  bankHashLogin();
  bankRefresh();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) bankRefresh(); });
}
