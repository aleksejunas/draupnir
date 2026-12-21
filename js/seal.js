// Private items locked with a password. Everything that tells what a private
// item is or what was paid on it is encrypted before it leaves the owner's
// devices: the item's name and categories; the shop, lines and image of
// purchases on it; the text, counterparty and KID of payments and invoices on
// it; the import rules that point to it; and what the bank feed remembers of
// the owner's private accounts. Amounts stay readable, so the others' sums
// («Privat – Kari») still add up.
//
// Sealed when it goes out, opened when it comes in: the owner's devices hold
// it in the clear; what is uploaded (sync, Dropbox backups, a new household
// key) has neutral values and the real ones in the column `sealed`. Others
// never have the key, so for them the rows stay sealed. updated_at is never
// changed by sealing or opening, so merging works as before.
//
// Ids that were built from the bank's text (bank purchases, payments,
// invoices, rules) are opaque for these rows: a keyed hash (privId) made when
// the row is stored, with a secret only the owner's devices have. Rows from
// before the password got new ids; the old ones are deleted (tombstones).
//
// Per person, synced: setting privlock:<person> = { salt, iter, kid, check,
// ids }. On the device: the key (AES-GCM, not extractable) and the id secret
// in IndexedDB, so the password is typed once per device. Forgotten
// password: the names are gone.

const SEAL_ITER = 600000;
const SEAL_SPEC = {
  items: { cols: ["name", "category", "subcategory", "note"], blank: { name: "Privat", category: "Privat", subcategory: "", note: null } },
  purchases: { cols: ["store", "lines", "image_path"], blank: { store: "", lines: null, image_path: null } },
  transactions: { cols: ["counterparty", "text", "kid"], blank: { counterparty: null, text: "", kid: null } },
  invoices: { cols: ["creditor", "invoice_no", "kid", "part"], blank: { creditor: "privat", invoice_no: null, kid: null, part: null } },
  import_rules: { cols: ["pattern"], blank: { pattern: null } },
  settings: { cols: ["value"], blank: { value: "{}" } },
  advances: { cols: ["name", "counterparty"], blank: { name: "Privat", counterparty: null } },
};
const sealKeys = new Map(); // person -> { key, kid, ids (base64 secret) }

const sealB64 = {
  enc: (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))),
  dec: (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
};

// ---- SHA-256, synchronous (ids are made while a row is stored) ----

const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

function sha256hex(text) {
  const msg = new TextEncoder().encode(text);
  const len = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(len);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(len - 4, msg.length * 8);
  view.setUint32(len - 8, Math.floor((msg.length * 8) / 2 ** 32));
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < len; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[i] + w[i]) >>> 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((v, i) => { h[i] = (h[i] + v) >>> 0; });
  }
  return [...h].map((v) => v.toString(16).padStart(8, "0")).join("");
}

// ---- Opaque ids ----

// Ids are made from the bank's text in these forms; random ones need nothing
const ID_PREFIXES = ["bank:", "butikk:", "vare:", "merke:"];
const isOpaque = (id) => /(^|:)s:[0-9a-f]{40}/.test(id);

// Whose locked set a new row belongs to: `person` (a private bank purchase,
// a rule) or the owner of its private item; null when not locked here
function sealOwner(person, itemId) {
  if (person && sealKeys.get(person)?.ids) return person;
  const it = itemId ? Store.item(itemId) : null;
  return it && it.private && it.person_id && sealKeys.get(it.person_id)?.ids ? it.person_id : null;
}

// An invoice row with opaque ids, when its item is locked
function sealInvoiceIds(row) {
  const owner = sealOwner(null, row.item_id);
  return owner ? { ...row, id: privId(row.id, owner), doc: row.doc ? privId(row.doc, owner) : row.doc } : row;
}

// "bank:2026-12-01:-129:kiwi" -> "bank:s:<40 hex>"; "<doc>#<item>" keeps "#<item>".
// Unchanged when the person has no id secret here, or it is opaque already.
function privId(id, person) {
  const secret = person && sealKeys.get(person)?.ids;
  // Random ids say nothing
  if (!secret || !id || isOpaque(id) || id.startsWith("inv:") || /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(id)) return id;
  const hash = id.indexOf("#");
  if (hash > 0) return `${privId(id.slice(0, hash), person)}${id.slice(hash)}`;
  const prefix = ID_PREFIXES.find((p) => id.startsWith(p)) || "";
  return `${prefix}s:${sha256hex(`${secret}|${id}`).slice(0, 40)}`;
}

// ---- Keys ----

async function sealDeriveKey(password, salt, iter) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

// "v1.<kid>.<iv+ciphertext, base64>"
async function sealText(k, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k.key, new TextEncoder().encode(text)));
  const all = new Uint8Array(12 + ct.length);
  all.set(iv);
  all.set(ct, 12);
  return `v1.${k.kid}.${sealB64.enc(all)}`;
}
async function openText(k, blob) {
  const [, , data] = blob.split(".");
  const b = sealB64.dec(data);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, k.key, b.slice(12)));
}

function privlock(person) {
  return person ? Store.setting(`privlock:${person}`) : null;
}

// Every key kept here, not only the current person's: a shared device that
// switches person must still seal what the other person has in the clear
async function loadSealKeys() {
  sealKeys.clear();
  for (const p of Store.people()) {
    const lock = privlock(p.id);
    const k = lock && await BankVault.raw("get", `seal:${p.id}`).catch(() => null);
    if (k && k.kid === lock.kid) sealKeys.set(p.id, k);
  }
}
let sealReady = Promise.resolve();

// ---- Rows that belong to a person's sealed set ----

function sealRows(db, person) {
  const items = queryAll(db, "SELECT id FROM items WHERE private = 1 AND person_id = ?", [person]).map((r) => r.id);
  const mine = new Set(items);
  const of = (table) => queryAll(db, `SELECT id, item_id FROM ${table}`).filter((r) => mine.has(r.item_id)).map((r) => r.id);
  const purchases = queryAll(db, "SELECT id, item_id, private_person FROM purchases")
    .filter((p) => mine.has(p.item_id) || p.private_person === person).map((p) => p.id);
  // What the bank feed remembers of the person's accounts that aren't shared as «Alt»
  const setting = (id) => { try { return JSON.parse(queryAll(db, "SELECT value FROM settings WHERE id = ?", [id])[0]?.value ?? "null"); } catch { return null; } };
  const privAccounts = queryAll(db, "SELECT id FROM accounts").map((a) => a.id).filter((acc) => {
    const feed = setting(`bankfeed:${acc}`);
    const owner = feed?.person || queryAll(db, "SELECT person_id FROM accounts WHERE id = ?", [acc])[0]?.person_id || null;
    const share = setting(`bankshare:${acc}`) || (owner ? "private" : "all");
    return owner === person && share !== "all";
  });
  const settings = privAccounts.map((acc) => `bankseen:${acc}`);
  // Money given from a private account to someone who shops (advance.js)
  const advances = queryAll(db, "SELECT id, account_id FROM advances").filter((a) => privAccounts.includes(a.account_id)).map((a) => a.id);
  // Rules: on the person's items, or made opaque for them (tags, private purchases)
  const rules = queryAll(db, "SELECT id, item_id, pattern FROM import_rules")
    .filter((r) => mine.has(r.item_id) || (r.pattern && privId(r.pattern, person) === r.id)).map((r) => r.id);
  return { items, purchases, transactions: of("transactions"), invoices: of("invoices"), import_rules: rules, settings, advances };
}

// Seal what `person` owns in `db` (in place; updated_at untouched)
async function sealIn(db, person, k) {
  for (const [table, ids] of Object.entries(sealRows(db, person))) {
    const { cols, blank } = SEAL_SPEC[table];
    for (const id of ids) {
      const row = queryAll(db, `SELECT ${cols.join(",")}, sealed FROM ${table} WHERE id = ?`, [id])[0];
      if (!row || row.sealed) continue;
      const blob = await sealText(k, JSON.stringify(Object.fromEntries(cols.map((c) => [c, row[c]]))));
      db.run(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")}, sealed = ? WHERE id = ?`,
        [...cols.map((c) => blank[c]), blob, id]);
    }
  }
}

// Open the sealed rows this device has a key for (in place); -> how many
async function openIn(db) {
  let n = 0;
  for (const k of sealKeys.values()) {
    for (const [table, { cols }] of Object.entries(SEAL_SPEC)) {
      for (const row of queryAll(db, `SELECT id, sealed FROM ${table} WHERE sealed LIKE ?`, [`v1.${k.kid}.%`])) {
        let values;
        try { values = JSON.parse(await openText(k, row.sealed)); } catch { continue; }
        db.run(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")}, sealed = NULL WHERE id = ?`,
          [...cols.map((c) => values[c] ?? null), row.id]);
        n++;
      }
    }
  }
  return n;
}

// A copy of the database to send away: sealed for each person whose key is here
async function sealBytes(bytes) {
  await sealReady;
  if (!sealKeys.size) return bytes;
  const db = new Store.SQL.Database(bytes);
  try {
    ensureSchema(db);
    for (const [person, k] of sealKeys) await sealIn(db, person, k);
    return db.export();
  } finally {
    db.close();
  }
}

// A database that came in: opened where this device has the key
async function openBytes(bytes) {
  await sealReady;
  if (!sealKeys.size) return bytes;
  const db = new Store.SQL.Database(bytes);
  try {
    ensureSchema(db);
    return (await openIn(db)) ? db.export() : bytes;
  } finally {
    db.close();
  }
}

// The person's rows go out again (sealed or not, as now set) everywhere
function bumpSealRows(person) {
  for (const [table, ids] of Object.entries(sealRows(Store.db, person))) {
    for (const id of ids) Store.db.run(`UPDATE ${table} SET updated_at = ? WHERE id = ?`, [Store.stamp(), id]);
  }
}

// Rows from before the password whose ids hold the bank's text get opaque ids:
// a copy under the new id, the old one deleted, references moved along
function rekeySealRows(person) {
  const db = Store.db;
  const rows = sealRows(db, person);
  const moved = new Map(); // table -> Map(old id -> new id)
  const copy = (table, oldId, changes) => {
    const cols = SYNCED_TABLES[table];
    const row = queryAll(db, `SELECT * FROM ${table} WHERE id = ?`, [oldId])[0];
    if (!row || row.deleted) return;
    const next = { ...row, ...changes, updated_at: Store.stamp() };
    db.run(`INSERT OR REPLACE INTO ${table}(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`, cols.map((c) => next[c] ?? null));
    db.run(`UPDATE ${table} SET deleted = 1, updated_at = ? WHERE id = ?`, [Store.stamp(), oldId]);
  };
  const map = (table, id) => {
    const next = privId(id, person);
    if (next === id) return id;
    if (!moved.has(table)) moved.set(table, new Map());
    moved.get(table).set(id, next);
    return next;
  };
  for (const id of rows.purchases) {
    const row = queryAll(db, "SELECT receipt_id FROM purchases WHERE id = ?", [id])[0];
    const nid = id.startsWith("bank:") ? map("purchases", id) : id;
    const rid = row?.receipt_id?.startsWith("bank:") ? privId(row.receipt_id, person) : row?.receipt_id;
    if (nid !== id || rid !== row?.receipt_id) copy("purchases", id, { id: nid, receipt_id: rid });
  }
  for (const id of rows.transactions) { const nid = map("transactions", id); if (nid !== id) copy("transactions", id, { id: nid }); }
  for (const id of rows.invoices) {
    const row = queryAll(db, "SELECT doc FROM invoices WHERE id = ?", [id])[0];
    const nid = map("invoices", id);
    const doc = row?.doc ? privId(row.doc, person) : null;
    if (nid !== id || doc !== row?.doc) copy("invoices", id, { id: nid, doc });
  }
  for (const id of rows.import_rules) {
    const nid = map("import_rules", id);
    if (nid !== id) copy("import_rules", id, { id: nid, pattern: id });
  }
  // Payments of invoices point at both
  const tx = moved.get("transactions") || new Map();
  const inv = moved.get("invoices") || new Map();
  for (const a of queryAll(db, "SELECT * FROM allocations WHERE deleted = 0")) {
    const t = tx.get(a.tx_id) || a.tx_id;
    const i = inv.get(a.invoice_id) || a.invoice_id;
    if (t !== a.tx_id || i !== a.invoice_id) copy("allocations", a.id, { id: `${t}|${i}`, tx_id: t, invoice_id: i });
  }
}

// ---- Turning it on and off ----

async function sealSetKey(person, password, lock) {
  const key = await sealDeriveKey(password, sealB64.dec(lock.salt), lock.iter);
  const k = { key, kid: lock.kid };
  try {
    if (await openText(k, lock.check) !== "draupnir") return null;
    if (lock.ids) k.ids = await openText(k, lock.ids);
  } catch {
    return null; // wrong password
  }
  return k;
}

// A new lock for `me` (new salt and key). The id secret is kept when there is
// one, so the opaque ids stay the same; else a new one.
async function sealNewLock(password, ids = null) {
  const lock = { salt: sealB64.enc(crypto.getRandomValues(new Uint8Array(16))), iter: SEAL_ITER,
    kid: [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("") };
  const key = await sealDeriveKey(password, sealB64.dec(lock.salt), lock.iter);
  const k = { key, kid: lock.kid, ids: ids || sealB64.enc(crypto.getRandomValues(new Uint8Array(32))) };
  lock.check = await sealText(k, "draupnir");
  lock.ids = await sealText(k, k.ids);
  await BankVault.raw("put", `seal:${me}`, k);
  sealKeys.set(me, k);
  Store.setSetting(`privlock:${me}`, lock);
  return k;
}

async function sealEnable(password) {
  await sealNewLock(password);
  rekeySealRows(me);
  bumpSealRows(me);
  Store.changed();
}

// -> false on a wrong password
async function sealUnlock(password) {
  const lock = privlock(me);
  const k = lock && await sealSetKey(me, password, lock);
  if (!k) return false;
  await BankVault.raw("put", `seal:${me}`, k);
  sealKeys.set(me, k);
  await openIn(Store.db);
  // A lock from before ids were sealed: it gets an id secret now
  if (!k.ids) {
    k.ids = sealB64.enc(crypto.getRandomValues(new Uint8Array(32)));
    await BankVault.raw("put", `seal:${me}`, k);
    Store.setSetting(`privlock:${me}`, { ...lock, ids: await sealText(k, k.ids) });
    rekeySealRows(me);
    bumpSealRows(me);
  }
  Store.changed();
  return true;
}

async function sealChange(oldPassword, newPassword) {
  const lock = privlock(me);
  const old = lock && await sealSetKey(me, oldPassword, lock);
  if (!old) return false;
  await sealNewLock(newPassword, old.ids);
  rekeySealRows(me);
  bumpSealRows(me); // the rows go out again with the new key
  Store.changed();
  return true;
}

async function sealDisable(password) {
  const lock = privlock(me);
  if (!lock || !(await sealSetKey(me, password, lock))) return false;
  Store.setSetting(`privlock:${me}`, null);
  sealKeys.delete(me);
  await BankVault.raw("delete", `seal:${me}`).catch(() => {});
  bumpSealRows(me);
  Store.changed();
  return true;
}

// Forget the key on this device: the private rows are sealed here too
async function sealLockDevice() {
  const k = sealKeys.get(me);
  if (!k) return;
  await sealIn(Store.db, me, k);
  sealKeys.delete(me);
  await BankVault.raw("delete", `seal:${me}`).catch(() => {});
  Store.changed();
}

// ---- Screens ----

// On a device of the owner without the key: the private items are locked
function sealLocked() {
  return !!me && !!privlock(me) && !sealKeys.has(me) && Store.items().some((it) => it.sealed && it.person_id === me);
}

function renderSealBanner() {
  const box = document.getElementById("sealBanner");
  if (!box) return;
  box.replaceChildren(...(sealLocked() ? [el("div", { class: "card seal-banner" },
    el("h2", { text: "🔒 Dine private poster er låst" }),
    el("p", { class: "muted small", text: "De er kryptert med passordet ditt. Skriv det inn én gang på denne enheten for å se og endre dem. Til da hentes ikke kjøp fra dine private kontoer i banken." }),
    el("button", { type: "button", class: "btn-primary", text: "Lås opp", onclick: () => openSealDialog("unlock") }))] : []));
}

function renderSealSettings() {
  const box = document.getElementById("sealSettings");
  if (!box) return;
  if (!me) {
    box.replaceChildren(el("p", { class: "muted small", text: "Velg hvem du er på denne enheten (over), så kan du låse dine private poster med et passord." }));
    return;
  }
  const lock = privlock(me);
  const others = Store.people().filter((p) => p.id !== me && privlock(p.id)).map((p) => p.name);
  const btn = (text, mode, kind = "btn-ghost") => el("button", { type: "button", class: kind, text, onclick: () => openSealDialog(mode) });
  box.replaceChildren(...[
    el("p", { class: "muted small", text: lock
      ? `På: dine private poster, kjøpene, betalingene og fakturaene på dem, og det banken har hentet fra dine private kontoer, er kryptert med passordet ditt.${sealKeys.has(me) ? "" : " Låst på denne enheten."}`
      : "Av. De andre i husstanden ser ikke dine private poster i appen, men de ligger lesbart i den delte databasen. Med et passord krypteres navn, kategori, butikk, banktekst og fakturaer; beløpene står åpne, så summene går opp." }),
    others.length ? el("p", { class: "muted small", text: `Også på for: ${others.join(", ")}.` }) : null,
    el("div", { class: "footer-actions" }, ...(lock
      ? [sealKeys.has(me) ? btn("Bytt passord", "change") : btn("Lås opp", "unlock", "btn-primary"),
        sealKeys.has(me) ? btn("Lås på denne enheten", "lock") : null, btn("Slå av", "disable")].filter(Boolean)
      : [btn("Lås med passord", "enable", "btn-primary")])),
  ].filter(Boolean));
}

function openSealDialog(mode) {
  if (mode === "lock") {
    sealLockDevice().then(() => { showToast("Private poster er låst på denne enheten"); render(); });
    return;
  }
  const d = document.getElementById("sealDialog");
  // Each field with «Vis» to see what is typed; one tick shows them all
  const inputs = [];
  const showInput = (input, btn, on) => {
    input.type = on ? "text" : "password";
    btn.textContent = on ? "Skjul" : "Vis";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  };
  const pw = (name, label) => {
    const input = el("input", { type: "password", name, autocomplete: name === "old" || mode === "unlock" || mode === "disable" ? "current-password" : "new-password",
      required: true, autocapitalize: "off", spellcheck: "false" });
    const btn = el("button", { type: "button", class: "btn-ghost small-btn seal-show", text: "Vis", "aria-pressed": "false",
      "aria-label": `Vis ${label.toLowerCase()}`, onclick: () => showInput(input, btn, input.type === "password") });
    inputs.push([input, btn]);
    return el("label", { class: "field" }, el("span", { text: label }), el("span", { class: "seal-input" }, input, btn));
  };
  const error = el("p", { class: "bad-text small", hidden: true, role: "alert" });
  const titles = { enable: "Lås private poster med passord", unlock: "Lås opp private poster", change: "Bytt passord", disable: "Slå av krypteringen" };
  // Only this mode's fields are made (each one is listed in `inputs`)
  const fields = {
    enable: () => [pw("pw", "Passord (minst 8 tegn)"), pw("pw2", "Skriv det en gang til")],
    unlock: () => [pw("pw", "Passord")],
    change: () => [pw("old", "Nåværende passord"), pw("pw", "Nytt passord (minst 8 tegn)"), pw("pw2", "Skriv det nye en gang til")],
    disable: () => [pw("pw", "Passord")],
  }[mode]();
  const warn = mode === "enable" || mode === "change" ? el("p", { class: "seal-warn small" },
    el("b", { text: "Glemmer du passordet, kan ingen lese dine private poster igjen." }),
    " Ingen kan hente dem tilbake, heller ikke appen. Ta gjerne en kopi først: ",
    el("button", { type: "button", class: "btn-ghost small-btn", text: "Last ned databasefil",
      onclick: () => document.getElementById("exportDbBtn").click() })) : null;
  const two = mode === "enable" || mode === "change";
  const showAll = two ? el("label", { class: "seal-showall small" },
    el("input", { type: "checkbox", onchange: (e) => inputs.forEach(([i, b]) => showInput(i, b, e.target.checked)) }), " Vis passordene") : null;
  // While typing the new one twice: alike or not
  const same = two ? el("p", { class: "small seal-same", "aria-live": "polite" }) : null;
  const checkSame = () => {
    const [a, b] = ["pw", "pw2"].map((n) => inputs.find(([i]) => i.name === n)?.[0].value || "");
    same.textContent = !b ? "" : a === b ? "Passordene er like ✓" : "Passordene er ikke like";
    same.className = `small seal-same ${!b ? "" : a === b ? "good-text" : "bad-text"}`;
  };
  if (two) inputs.forEach(([i]) => { if (i.name === "pw" || i.name === "pw2") i.addEventListener("input", checkSame); });
  const submit = el("button", { type: "submit", class: "btn-primary", text: { enable: "Lås", unlock: "Lås opp", change: "Bytt", disable: "Slå av" }[mode] });
  // Who the password is for, so a password manager (1Password, Chrome) offers
  // to make one, saves it under this name and fills it in later. Hidden, as
  // Chrome advises for a form without a visible username.
  const who = Store.people().find((p) => p.id === me)?.name || "";
  const account = el("input", { type: "text", name: "username", autocomplete: "username", value: `Draupnir – ${who}`,
    readonly: true, tabindex: "-1", "aria-hidden": "true", style: "display:none" });
  const form = el("form", { class: "seal-form", onsubmit: async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    error.hidden = true;
    if ((mode === "enable" || mode === "change") && f.pw.value.length < 8) { error.textContent = "Passordet må ha minst 8 tegn."; error.hidden = false; return; }
    if (f.pw2 && f.pw.value !== f.pw2.value) { error.textContent = "Passordene er ikke like."; error.hidden = false; return; }
    submit.disabled = true;
    submit.textContent = "Et øyeblikk …";
    let ok = true;
    try {
      if (mode === "enable") await sealEnable(f.pw.value);
      else if (mode === "unlock") ok = await sealUnlock(f.pw.value);
      else if (mode === "change") ok = await sealChange(f.old.value, f.pw.value);
      else ok = await sealDisable(f.pw.value);
    } catch (err) {
      console.error(err);
      ok = false;
    }
    if (!ok) {
      error.textContent = mode === "enable" ? "Det gikk ikke. Prøv igjen." : "Feil passord.";
      error.hidden = false;
      submit.disabled = false;
      submit.textContent = "Prøv igjen";
      return;
    }
    d.close();
    showToast({ enable: "Dine private poster er låst med passord", unlock: "Låst opp", change: "Passordet er byttet", disable: "Krypteringen er slått av" }[mode]);
    render();
  } },
  ...[el("h2", { text: titles[mode] }), warn, account, ...fields, showAll, same, error].filter(Boolean),
  el("div", { class: "dialog-actions" }, el("span", { class: "spacer" }),
    el("button", { type: "button", class: "btn-ghost", text: "Avbryt", onclick: () => d.close() }), submit));
  d.replaceChildren(form);
  d.showModal();
}

function initSeal() {
  sealReady = loadSealKeys().catch((e) => console.error("seal keys", e)).then(() => { if (sealKeys.size) render(); });
}
