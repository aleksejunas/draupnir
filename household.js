// Household sync: the database and files go to Draupnir's own sync server
// (server/worker.js), encrypted on the device. Everyone in the household has
// the same secret (32 random bytes, shared in the invitation link); from it
// come the encryption keys, which never leave the device, and the access key
// the server checks. The server can't read the data or the file names.
//
// Stored per device in localStorage (never in the database, so never synced):
//   draupnir-household = { id, secret, seen }   (id and secret base64url)
// seen: the household has been on the server. If it then disappears (a new
// key was made, or it was deleted), this device must not create it again.

// The sync server. Empty: household sync isn't offered. A test or a local
// server can point elsewhere with localStorage["draupnir-sync-url"].
const SYNC_URL = "";
const HOUSEHOLD_KEY = "draupnir-household";
const HUS = "hus:"; // prefix of stored file paths that live in the household

function syncUrl() {
  return localStorage.getItem("draupnir-sync-url") || SYNC_URL;
}

const b64u = {
  encode(bytes) {
    let s = "";
    for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  decode(text) {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};

// ---- Keys ----

let householdKeys = null; // { forSecret, data, names, nameIv, auth }

async function deriveHouseholdKeys(secret) {
  const base = await crypto.subtle.importKey("raw", b64u.decode(secret), "HKDF", false, ["deriveKey", "deriveBits"]);
  const params = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode(info) });
  const aes = (info) => crypto.subtle.deriveKey(params(info), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return {
    forSecret: secret,
    data: await aes("draupnir data v1"),
    names: await aes("draupnir names v1"),
    nameIv: await crypto.subtle.deriveKey(params("draupnir name-iv v1"), base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]),
    auth: b64u.encode(await crypto.subtle.deriveBits(params("draupnir auth v1"), base, 256)),
  };
}

function householdState() {
  try {
    const s = JSON.parse(localStorage.getItem(HOUSEHOLD_KEY));
    return s?.id && s?.secret ? s : null;
  } catch {
    return null;
  }
}

function markSeen() {
  const s = householdState();
  if (s && !s.seen) localStorage.setItem(HOUSEHOLD_KEY, JSON.stringify({ ...s, seen: true }));
}

async function keys() {
  const s = householdState();
  if (!s) throw new Error("ikke med i en husstand");
  if (householdKeys?.forSecret !== s.secret) householdKeys = await deriveHouseholdKeys(s.secret);
  return householdKeys;
}

// ---- Encryption: version byte 1, 12-byte IV, AES-GCM ciphertext ----

async function encryptBytes(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(13 + ct.length);
  out[0] = 1;
  out.set(iv, 1);
  out.set(ct, 13);
  return out;
}

async function decryptBytes(key, bytes) {
  const b = new Uint8Array(bytes);
  if (b[0] !== 1) throw new Error("ukjent format");
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(1, 13) }, key, b.slice(13)));
  } catch {
    throw new Error("kunne ikke dekryptere – feil nøkkel?");
  }
}

// A path segment ("kvitteringer", "2026-12-05-kiwi-1500.jpg") becomes an
// opaque, deterministic name: the same segment always gives the same name,
// so files can be found again, and listing a folder can be decrypted back.
async function sealName(segment) {
  const k = await keys();
  const plain = new TextEncoder().encode(segment);
  const iv = new Uint8Array(await crypto.subtle.sign("HMAC", k.nameIv, plain)).slice(0, 12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k.names, plain));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64u.encode(out);
}

async function openName(name) {
  const k = await keys();
  const b = b64u.decode(name);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, k.names, b.slice(12));
  return new TextDecoder().decode(plain);
}

// "/kvitteringer/2026-12/a.jpg" or "hus:/kvitteringer/…" -> "<sealed>/<sealed>/<sealed>"
async function sealPath(path) {
  const segments = path.replace(/^hus:/, "").split("/").filter(Boolean);
  return (await Promise.all(segments.map(sealName))).join("/");
}

// ---- Server calls ----

async function hhFetch(rest, { method = "GET", body, headers = {} } = {}) {
  const s = householdState();
  const k = await keys();
  const res = await fetch(`${syncUrl()}/h/${s.id}/${rest}`, {
    method,
    body,
    headers: { Authorization: `Bearer ${k.auth}`, ...headers },
  });
  if (res.status === 401) throw new Error("husstandsnøkkelen er ikke gyldig lenger");
  return res;
}

async function hhError(what, res) {
  return new Error(`${what} ${res.status}: ${(await res.text().catch(() => "")).slice(0, 100)}`);
}

const HouseholdRemote = {
  label: "Husstand",
  where: "i husstanden",
  connected: () => !!householdState() && !!syncUrl(),
  owns: (path) => typeof path === "string" && path.startsWith(HUS),
  async download() {
    const res = await hhFetch("db");
    if (res.status === 404) {
      if (householdState()?.seen) throw new Error("husstanden finnes ikke lenger – be om en ny invitasjon");
      return { bytes: null, rev: null };
    }
    if (!res.ok) throw await hhError("nedlasting", res);
    markSeen();
    const rev = res.headers.get("ETag");
    return { bytes: await decryptBytes((await keys()).data, await res.arrayBuffer()), rev };
  },
  async upload(bytes, rev) {
    const body = await encryptBytes((await keys()).data, bytes);
    const res = await hhFetch("db", { method: "PUT", body, headers: rev ? { "If-Match": rev } : { "If-None-Match": "*" } });
    if (res.status === 412) return false;
    if (!res.ok) throw await hhError("opplasting", res);
    markSeen();
    return true;
  },
  // Like Dropbox: with autorename a taken name becomes "a (1).jpg"
  async putFile(path, data, { autorename = false } = {}) {
    const clean = path.replace(/^hus:/, "");
    const plain = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
    const body = await encryptBytes((await keys()).data, plain);
    const m = /^(.*?)(\.[^./]*)?$/.exec(clean);
    for (let n = 0; n < 100; n++) {
      const candidate = n ? `${m[1]} (${n})${m[2] || ""}` : clean;
      const res = await hhFetch(`f/${await sealPath(candidate)}`, { method: "PUT", body, headers: { "If-None-Match": "*" } });
      if (res.ok) return HUS + candidate;
      if (res.status !== 412) throw await hhError("opplasting", res);
      if (!autorename) return null;
    }
    throw new Error("for mange filer med samme navn");
  },
  async getFile(path) {
    const res = await hhFetch(`f/${await sealPath(path)}`);
    if (!res.ok) throw await hhError("nedlasting", res);
    return new Blob([await decryptBytes((await keys()).data, await res.arrayBuffer())]);
  },
  async listFiles(dir) {
    const prefix = `${await sealPath(dir)}/`;
    const res = await hhFetch(`f?prefix=${encodeURIComponent(prefix)}`);
    if (!res.ok) throw await hhError("liste", res);
    const names = [];
    for (const n of await res.json()) {
      try { names.push(await openName(n)); } catch { /* not ours: skip */ }
    }
    return names;
  },
  async deleteFile(path) {
    const res = await hhFetch(`f/${await sealPath(path)}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw await hhError("sletting", res);
  },
};
REMOTES.unshift(HouseholdRemote);

// ---- Making and leaving a household ----

function newHouseholdState() {
  return {
    id: b64u.encode(crypto.getRandomValues(new Uint8Array(16))),
    secret: b64u.encode(crypto.getRandomValues(new Uint8Array(32))),
  };
}

// A new household with what is on this device; the first sync uploads it
async function createHousehold() {
  localStorage.setItem(HOUSEHOLD_KEY, JSON.stringify(newHouseholdState()));
  householdKeys = null;
  renderHousehold();
  await sync();
  renderHousehold();
}

// ---- Settings card ----

function renderHousehold() {
  const box = document.getElementById("householdBox");
  if (!box) return;
  box.hidden = !syncUrl();
  if (!syncUrl()) return;
  const inOne = !!householdState();
  document.getElementById("householdIntro").textContent = inOne
    ? "Denne enheten er med i en husstand. Alt synkes kryptert mellom enhetene i husstanden – serveren kan ikke lese det."
    : "Del økonomien med de du bor med. Alt krypteres på enheten før det sendes, og ingen trenger konto.";
  document.getElementById("householdCreateBtn").hidden = inOne;
  // Dropbox is the other way to sync; one at a time
  document.getElementById("syncConnectBtn").hidden = inOne;
}

function initHousehold() {
  document.getElementById("householdCreateBtn").addEventListener("click", async () => {
    const msg = "Lage en husstand?\n\nDataene på denne enheten lastes opp kryptert. Etterpå kan du invitere andre.";
    if (!confirm(msg)) return;
    try {
      await createHousehold();
    } catch (e) {
      alert(`Fikk ikke laget husstanden: ${e.message}`);
    }
  });
  renderHousehold();
}
