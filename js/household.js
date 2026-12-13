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
const SYNC_URL = "https://draupnir-sync.photo-bba.workers.dev";
const HOUSEHOLD_KEY = "draupnir-household";
const HUS = "hus:"; // prefix of stored file paths that live in the household
// Turnstile site key (public) for spam protection when a household is
// created. Empty: no check. Set it before the server gets TURNSTILE_SECRET.
const TURNSTILE_SITE_KEY = "";
let creationToken = null; // sent with the upload that creates the household
let creationRefused = false; // the server said no to it (403)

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
async function sealName(segment, k = null) {
  k ||= await keys();
  const plain = new TextEncoder().encode(segment);
  const iv = new Uint8Array(await crypto.subtle.sign("HMAC", k.nameIv, plain)).slice(0, 12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k.names, plain));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64u.encode(out);
}

async function openName(name, k = null) {
  k ||= await keys();
  const b = b64u.decode(name);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, k.names, b.slice(12));
  return new TextDecoder().decode(plain);
}

// "/kvitteringer/2026-12/a.jpg" or "hus:/kvitteringer/…" -> "<sealed>/<sealed>/<sealed>"
async function sealPath(path, k = null) {
  const segments = path.replace(/^hus:/, "").split("/").filter(Boolean);
  return (await Promise.all(segments.map((s) => sealName(s, k)))).join("/");
}

// ---- Server calls ----

async function hhFetch(rest, { method = "GET", body, headers = {} } = {}, s = householdState(), k = null) {
  k ||= await keys();
  const res = await fetch(`${syncUrl()}/h/${s.id}${rest ? `/${rest}` : ""}`, {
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
    const create = rev ? {} : { "If-None-Match": "*", ...(creationToken ? { "X-Turnstile": creationToken } : {}) };
    if (!rev) creationToken = null; // a token works once
    const res = await hhFetch("db", { method: "PUT", body, headers: rev ? { "If-Match": rev } : create });
    if (res.status === 412) return false;
    if (res.status === 403 && !rev) {
      creationRefused = true;
      throw new Error("serveren kunne ikke bekrefte at du ikke er en robot – prøv igjen");
    }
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

// A new household with what is on this device; the first sync uploads it.
// Coming from Dropbox, the receipt images move along.
async function createHousehold() {
  creationToken = await humanToken();
  creationRefused = false;
  localStorage.setItem(HOUSEHOLD_KEY, JSON.stringify(newHouseholdState()));
  householdKeys = null;
  renderHousehold();
  await sync();
  // Refused (the check failed): no household after all, so the next sync doesn't try again
  if (creationRefused && !householdState()?.seen) {
    creationToken = null;
    localStorage.removeItem(HOUSEHOLD_KEY);
    householdKeys = null;
    renderHousehold();
    throw new Error("serveren tok ikke imot den nye husstanden. Prøv igjen litt senere.");
  }
  if (isConnectedDropbox()) await moveFromDropbox();
  renderHousehold();
}

// Receipts whose image is still in Dropbox: { receiptId, path }
function imagesInDropbox() {
  const seen = new Map();
  for (const p of Store.purchases({})) {
    if (p.image_path && !p.image_path.startsWith(HUS) && !seen.has(p.receipt_id)) seen.set(p.receipt_id, p.image_path);
  }
  return [...seen].map(([receiptId, path]) => ({ receiptId, path }));
}

// Each image is fetched from Dropbox and stored, encrypted, in the household.
// The files in Dropbox are left where they are. When all have moved, Dropbox
// is disconnected; if some failed, it stays so they can still be shown and
// moved later («Flytt kvitteringsbilder fra Dropbox»).
async function moveFromDropbox() {
  const todo = imagesInDropbox();
  let moved = 0;
  let failed = 0;
  const progress = el("p", { class: "muted" });
  const show = () => { progress.textContent = `Flytter kvitteringsbilder fra Dropbox: ${moved + failed} av ${todo.length}`; };
  if (todo.length) {
    showHouseholdDialog(el("h2", { text: "Flytter fra Dropbox" }), progress);
    show();
  }
  for (const t of todo) {
    try {
      const blob = await DropboxRemote.getFile(t.path);
      const path = await HouseholdRemote.putFile(t.path, blob, { autorename: true });
      Store.setReceiptImage(t.receiptId, path);
      moved++;
    } catch (e) {
      console.warn("move receipt image", t.path, e);
      failed++;
    }
    show();
  }
  if (moved) await sync();
  if (!failed) {
    await disconnect();
    sync(); // the status line shows the household again
  }
  const lines = [
    "Husstanden er laget. Dataene synkes nå kryptert gjennom husstanden i stedet for Dropbox.",
    moved ? `${moved} ${moved === 1 ? "kvitteringsbilde" : "kvitteringsbilder"} er flyttet.` : "",
    failed ? `${failed} ${failed === 1 ? "bilde" : "bilder"} kunne ikke flyttes. Dropbox er fortsatt koblet til, så de kan vises og flyttes senere.`
      : "Dropbox er koblet fra. Filene der blir liggende – slett dem selv når du vil.",
  ].filter(Boolean);
  showHouseholdDialog(el("h2", { text: "Ferdig" }), ...lines.map((t) => el("p", { class: "muted small", text: t })),
    el("div", { class: "dialog-actions" }, el("span", { class: "spacer" }), dialogButton("OK", () => householdDialog().close(), "btn-primary")));
  return { moved, failed };
}

// A new key: everything is copied to a new household (new id and secret),
// then the old one is deleted. Other devices lose access and are told to ask
// for a new invitation. File paths stored in the database stay the same.
async function rotateHouseholdKey() {
  await sync();
  const oldS = householdState();
  const oldK = await keys();
  const newS = newHouseholdState();
  const newK = await deriveHouseholdKeys(newS.secret);
  const progress = el("p", { class: "muted" });
  showHouseholdDialog(el("h2", { text: "Lager ny nøkkel" }), progress);
  try {
    const list = await hhFetch("f?all=1", {}, oldS, oldK);
    if (!list.ok) throw await hhError("liste", list);
    const sealed = await list.json();
    // The database first: it creates the new household
    progress.textContent = "Flytter dataene …";
    const human = await humanToken();
    const db = await hhFetch("db", { method: "PUT", body: await encryptBytes(newK.data, await sealBytes(Store.exportBytes())),
      headers: { "If-None-Match": "*", ...(human ? { "X-Turnstile": human } : {}) } }, newS, newK);
    if (!db.ok) throw await hhError("opplasting", db);
    let n = 0;
    for (const sp of sealed) {
      progress.textContent = `Flytter filer: ${++n} av ${sealed.length}`;
      const plain = (await Promise.all(sp.split("/").map((x) => openName(x, oldK)))).join("/");
      const res = await hhFetch(`f/${sp}`, {}, oldS, oldK);
      if (!res.ok) throw await hhError("nedlasting", res);
      const data = await decryptBytes(oldK.data, await res.arrayBuffer());
      const put = await hhFetch(`f/${await sealPath(plain, newK)}`, { method: "PUT", body: await encryptBytes(newK.data, data) }, newS, newK);
      if (!put.ok) throw await hhError("opplasting", put);
    }
  } catch (e) {
    // The old household is untouched; throw away what was made of the new one
    await hhFetch("", { method: "DELETE" }, newS, newK).catch(() => {});
    showHouseholdDialog(el("h2", { text: "Fikk ikke laget ny nøkkel" }),
      el("p", { text: `${e.message}. Husstanden er som før.` }),
      el("div", { class: "dialog-actions" }, el("span", { class: "spacer" }), dialogButton("Lukk", () => householdDialog().close(), "btn-primary")));
    return false;
  }
  localStorage.setItem(HOUSEHOLD_KEY, JSON.stringify({ ...newS, seen: true }));
  householdKeys = null;
  await hhFetch("", { method: "DELETE" }, oldS, oldK).catch((e) => console.warn("delete old household", e));
  await sync();
  renderHousehold();
  openInvite();
  householdDialog().querySelector("h2").textContent = "Ny nøkkel laget";
  householdDialog().querySelector("p").textContent = "De andre enhetene har mistet tilgangen. Del den nye lenken med dem som skal være med. " +
    "Alle med lenken kan se og endre økonomien.";
  return true;
}

// This device stops syncing; its data stays, and the household goes on
function leaveHousehold() {
  localStorage.removeItem(HOUSEHOLD_KEY);
  householdKeys = null;
  setStatus(isConnected() ? "" : "Ikke med i en husstand – lagres bare på denne enheten");
  renderHousehold();
  if (isConnected()) sync();
}

// ---- Invitations ----
// The link carries the household: …/draupnir/#hus=<id>.<secret>. What comes
// after # is never sent to any server, GitHub Pages included.

const INVITE = /hus=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})/;

function inviteLink() {
  const s = householdState();
  return `${location.origin}${location.pathname}#hus=${s.id}.${s.secret}`;
}

function parseInvite(text) {
  const m = INVITE.exec(text || "");
  return m ? { id: m[1], secret: m[2] } : null;
}

const householdDialog = () => document.getElementById("householdDialog");

// A Turnstile token for creating a household; null when there is no site key.
// Usually nothing to do; now and then Cloudflare asks for a tap.
let turnstileLoad = null;
function humanToken() {
  if (!TURNSTILE_SITE_KEY) return Promise.resolve(null);
  turnstileLoad ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.onload = resolve;
    s.onerror = () => { turnstileLoad = null; reject(new Error("fikk ikke lastet sjekken fra Cloudflare. Er du på nett?")); };
    document.head.append(s);
  });
  return turnstileLoad.then(() => new Promise((resolve, reject) => {
    const box = el("div", { class: "turnstile-box" });
    const d = showHouseholdDialog(el("h2", { text: "Et øyeblikk" }),
      el("p", { class: "muted small", text: "Sjekker at du ikke er en robot før husstanden lages." }), box,
      el("div", { class: "dialog-actions" }, el("span", { class: "spacer" }),
        dialogButton("Avbryt", () => { d.close(); reject(new Error("avbrutt")); })));
    window.turnstile.render(box, { sitekey: TURNSTILE_SITE_KEY, action: "household", appearance: "interaction-only",
      callback: (token) => { d.close(); resolve(token); },
      "error-callback": () => { d.close(); reject(new Error("sjekken fra Cloudflare feilet – prøv igjen")); } });
  }));
}

function showHouseholdDialog(...children) {
  const d = householdDialog();
  d.replaceChildren(el("form", { method: "dialog", class: "household-form" }, ...children));
  if (!d.open) d.showModal();
  return d;
}

const dialogButton = (text, onclick, kind = "btn-ghost") =>
  el("button", { type: "button", class: kind, text, onclick });

function openInvite() {
  const link = inviteLink();
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  const code = el("div", { class: "household-qr", "aria-label": "QR-kode med invitasjonslenken" });
  code.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  showHouseholdDialog(
    el("h2", { text: "Inviter til husstanden" }),
    el("p", { class: "muted small", text: "Skann koden med kameraet på den andre telefonen, eller send lenken. " +
      "Alle med lenken kan se og endre økonomien – del den bare med de du bor med." }),
    code,
    el("div", { class: "dialog-actions" },
      navigator.share ? dialogButton("Del lenken", () =>
        navigator.share({ title: "Draupnir", text: "Bli med i husstanden min i Draupnir", url: link }).catch(() => {})) : null,
      dialogButton("Kopier lenken", async () => {
        try {
          await navigator.clipboard.writeText(link);
          showToast("Lenken er kopiert");
        } catch {
          prompt("Kopier lenken", link);
        }
      }),
      el("span", { class: "spacer" }),
      dialogButton("Lukk", () => householdDialog().close(), "btn-primary")));
}

// For a device where the link opens in the wrong place (an installed app on
// iPhone has its own storage, apart from Safari): paste it instead
function openPasteInvite() {
  const input = el("input", { type: "text", id: "invitePaste", placeholder: "https://…#hus=…", autocomplete: "off" });
  const error = el("p", { class: "bad-text small", hidden: true });
  const go = () => {
    const inv = parseInvite(input.value);
    if (!inv) {
      error.textContent = "Det ser ikke ut som en invitasjonslenke.";
      error.hidden = false;
      return;
    }
    openJoin(inv.id, inv.secret);
  };
  showHouseholdDialog(
    el("h2", { text: "Bli med i en husstand" }),
    el("p", { class: "muted small", text: "Åpne lenken du fikk, eller skann QR-koden med kameraet. " +
      "Åpnes lenken i nettleseren i stedet for appen, kopierer du den og limer den inn her." }),
    el("div", { class: "field" }, el("label", { for: "invitePaste", text: "Invitasjonslenke" }), input),
    error,
    el("div", { class: "dialog-actions" },
      el("span", { class: "spacer" }),
      dialogButton("Avbryt", () => householdDialog().close()),
      dialogButton("Fortsett", go, "btn-primary")));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  input.focus();
}

// The household's database, read with the keys from the link (nothing saved)
async function fetchInvitedHousehold(id, secret) {
  const k = await deriveHouseholdKeys(secret);
  const res = await hhFetch("db", {}, { id, secret }, k);
  if (res.status === 404) throw new Error("Fant ikke husstanden. Lenken kan være gammel – be om en ny.");
  if (!res.ok) throw await hhError("nedlasting", res);
  return decryptBytes(k.data, await res.arrayBuffer());
}

async function openJoin(id, secret) {
  if (householdState()?.id === id) {
    householdDialog().close();
    showToast("Denne enheten er allerede med i husstanden");
    return;
  }
  if (!syncUrl()) return;
  showHouseholdDialog(el("h2", { text: "Bli med i husstanden" }), el("p", { class: "muted", text: "Henter husstanden …" }));
  let bytes;
  try {
    bytes = await fetchInvitedHousehold(id, secret);
  } catch (e) {
    const msg = e.message.includes("ikke gyldig") ? "Lenken er ikke gyldig lenger. Be om en ny invitasjon." : e.message;
    showHouseholdDialog(
      el("h2", { text: "Fikk ikke blitt med" }),
      el("p", { text: navigator.onLine ? msg : "Du er ikke på nett. Prøv igjen når du har dekning." }),
      el("div", { class: "dialog-actions" }, el("span", { class: "spacer" }), dialogButton("Lukk", () => householdDialog().close(), "btn-primary")));
    return;
  }
  const own = Store.items().length;
  const notes = [
    "Økonomien i husstanden synkes til denne enheten, kryptert.",
    householdState() ? "Denne enheten er med i en annen husstand nå. Den forlates." : "",
    own ? `Denne enheten har allerede ${own} ${own === 1 ? "post" : "poster"}. Slå dem sammen med husstanden, eller erstatt dem med det som er i husstanden. Det tas en kopi først.` : "",
  ].filter(Boolean);
  showHouseholdDialog(
    el("h2", { text: "Bli med i husstanden?" }),
    ...notes.map((t) => el("p", { class: "muted small", text: t })),
    el("div", { class: "dialog-actions" },
      el("span", { class: "spacer" }),
      dialogButton("Avbryt", () => householdDialog().close()),
      own ? dialogButton("Erstatt det som er her", () => joinHousehold(id, secret, bytes, "replace")) : null,
      dialogButton(own ? "Slå sammen" : "Bli med", () => joinHousehold(id, secret, bytes, "merge"), "btn-primary")));
}

async function joinHousehold(id, secret, bytes, mode) {
  try {
    if (Store.items().length) await Backup.now("manual");
    localStorage.setItem(HOUSEHOLD_KEY, JSON.stringify({ id, secret, seen: true }));
    householdKeys = null;
    if (mode === "replace") await Store.restoreFrom(await openBytes(bytes));
    else Store.mergeBytes(await openBytes(bytes));
    render();
    renderHousehold();
    await sync();
    askWhoAmI();
  } catch (e) {
    alert(`Fikk ikke blitt med: ${e.message}`);
  }
}

// Which person uses this device, so «Hvem» and private items work
function askWhoAmI() {
  const choose = (id) => {
    me = id;
    localStorage.setItem("draupnir-me", id);
    householdDialog().close();
    render();
    showToast("Du er med i husstanden");
  };
  const name = el("input", { type: "text", id: "whoNewName", placeholder: "Navnet ditt", autocomplete: "off" });
  const add = () => {
    const n = name.value.trim();
    if (!n) { name.focus(); return; }
    choose(Store.savePerson({ name: n, sort: Store.people().length }));
  };
  showHouseholdDialog(
    el("h2", { text: "Hvem er du?" }),
    el("p", { class: "muted small", text: "Velg deg selv. Da ser du dine private poster her, og «Hvem»-filteret vet hvem du er." }),
    el("div", { class: "who-list" }, ...Store.people().map((p) =>
      el("button", { type: "button", class: "btn-ghost who-person", style: `--person:${personColor(p.id)}`, text: p.name, onclick: () => choose(p.id) }))),
    el("div", { class: "row" }, name, dialogButton("Legg til", add)),
    el("div", { class: "dialog-actions" },
      el("span", { class: "spacer" }),
      dialogButton("Hopp over", () => { householdDialog().close(); showToast("Du er med i husstanden"); })));
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
}

// The app was opened from an invitation link: take it out of the address
// (so it isn't left in the history) and ask
function handleInviteLink() {
  const inv = parseInvite(location.hash);
  if (!inv) return;
  history.replaceState(null, "", location.pathname + location.search);
  if (syncUrl()) openJoin(inv.id, inv.secret);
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
  document.getElementById("householdJoinBtn").hidden = inOne;
  document.getElementById("householdInviteBtn").hidden = !inOne;
  document.getElementById("householdMoveBtn").hidden = !(inOne && isConnectedDropbox());
  document.getElementById("householdManage").hidden = !inOne;
  // Dropbox is the other way to sync; one at a time
  document.getElementById("syncConnectBtn").hidden = inOne;
}

function initHousehold() {
  document.getElementById("householdCreateBtn").addEventListener("click", async () => {
    const msg = "Lage en husstand?\n\nDataene på denne enheten lastes opp kryptert. Etterpå kan du invitere andre." +
      (isConnectedDropbox() ? "\n\nSynken flyttes fra Dropbox til husstanden, og kvitteringsbildene flyttes med." : "");
    if (!confirm(msg)) return;
    try {
      await createHousehold();
    } catch (e) {
      if (e.message !== "avbrutt") alert(`Fikk ikke laget husstanden: ${e.message}`);
    }
  });
  document.getElementById("householdInviteBtn").addEventListener("click", openInvite);
  document.getElementById("householdJoinBtn").addEventListener("click", openPasteInvite);
  document.getElementById("householdRotateBtn").addEventListener("click", () => {
    const msg = "Lage ny nøkkel?\n\nAlle andre enheter mister tilgangen til husstanden og må inviteres på nytt med en ny lenke. " +
      "Bruk dette hvis noen ikke skal være med lenger, eller lenken har kommet på avveie.";
    if (confirm(msg)) rotateHouseholdKey();
  });
  document.getElementById("householdLeaveBtn").addEventListener("click", () => {
    const msg = "Forlate husstanden?\n\nDataene blir liggende på denne enheten, men synkes ikke lenger. De andre beholder husstanden.";
    if (confirm(msg)) {
      leaveHousehold();
      showToast("Enheten er ikke lenger med i husstanden");
    }
  });
  document.getElementById("householdDeleteBtn").addEventListener("click", async () => {
    const msg = "Slette husstanden fra serveren?\n\nDatabasen og bildene på serveren slettes for alle, og ingen enheter synker med husstanden lenger. " +
      "Dataene blir liggende på enhetene. Dette kan ikke angres.";
    if (!confirm(msg)) return;
    try {
      const res = await hhFetch("", { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw await hhError("Sletting", res);
    } catch (e) {
      alert(`Fikk ikke slettet husstanden: ${e.message}`);
      return;
    }
    leaveHousehold();
    showToast("Husstanden er slettet fra serveren");
  });
  document.getElementById("householdMoveBtn").addEventListener("click", async () => {
    await moveFromDropbox();
    renderHousehold();
  });
  renderHousehold();
  handleInviteLink();
  // A link opened while the app is already open only changes the hash
  window.addEventListener("hashchange", handleInviteLink);
}
