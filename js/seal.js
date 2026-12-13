// Private items locked with a password. What tells what a private item is
// (its name, category and subcategory) and what was bought on it (shop,
// receipt lines, image) is encrypted before it leaves the owner's devices.
// Amounts stay readable, so the others' sums («Privat – Kari») still add up.
//
// Sealed when it goes out, opened when it comes in: the owner's devices hold
// it in the clear; what is uploaded (sync, Dropbox backups, a new household
// key) has neutral values and the real ones in the column `sealed`. Others
// never have the key, so for them the rows stay sealed. updated_at is never
// changed by sealing or opening, so merging works as before.
//
// Per person, synced: setting privlock:<person> = { salt, iter, kid, check }.
// On the device: the key (AES-GCM, not extractable) in IndexedDB, so the
// password is typed once per device. Forgotten password: the names are gone.
//
// Not sealed: ids built from the bank's text (bank purchases, payments,
// invoices, import rules), and payments and invoices on private bills.

const SEAL_ITER = 600000;
const SEAL_SPEC = {
  items: { cols: ["name", "category", "subcategory"], blank: { name: "Privat", category: "Privat", subcategory: "" } },
  purchases: { cols: ["store", "lines", "image_path"], blank: { store: "", lines: null, image_path: null } },
};
const sealKeys = new Map(); // person -> { key, kid }

const sealB64 = {
  enc: (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))),
  dec: (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
};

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
const sealKid = (blob) => (blob || "").split(".")[1] || "";

function privlock(person) {
  return person ? Store.setting(`privlock:${person}`) : null;
}

// ---- The key on this device ----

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
  const ids = new Set(items);
  const purchases = queryAll(db, "SELECT id, item_id, private_person FROM purchases")
    .filter((p) => ids.has(p.item_id) || p.private_person === person).map((p) => p.id);
  return { items, purchases };
}

// Seal what `person` owns in `db` (in place; updated_at untouched)
async function sealIn(db, person, k) {
  const rows = sealRows(db, person);
  for (const [table, ids] of Object.entries(rows)) {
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
  const rows = sealRows(Store.db, person);
  for (const [table, ids] of Object.entries(rows)) {
    for (const id of ids) Store.db.run(`UPDATE ${table} SET updated_at = ? WHERE id = ?`, [Store.stamp(), id]);
  }
}

// ---- Turning it on and off ----

async function sealSetKey(person, password, lock) {
  const key = await sealDeriveKey(password, sealB64.dec(lock.salt), lock.iter);
  const k = { key, kid: lock.kid };
  try {
    if (await openText(k, lock.check) !== "draupnir") return null;
  } catch {
    return null; // wrong password
  }
  return k;
}

async function sealEnable(password) {
  const lock = { salt: sealB64.enc(crypto.getRandomValues(new Uint8Array(16))), iter: SEAL_ITER,
    kid: [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("") };
  const key = await sealDeriveKey(password, sealB64.dec(lock.salt), lock.iter);
  lock.check = await sealText({ key, kid: lock.kid }, "draupnir");
  await BankVault.raw("put", `seal:${me}`, { key, kid: lock.kid });
  sealKeys.set(me, { key, kid: lock.kid });
  Store.setSetting(`privlock:${me}`, lock);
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
  if (await openIn(Store.db)) Store.changed();
  return true;
}

async function sealChange(oldPassword, newPassword) {
  const lock = privlock(me);
  if (!lock || !(await sealSetKey(me, oldPassword, lock))) return false;
  await sealEnable(newPassword); // new salt and kid; the rows go out again with the new key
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
    el("p", { class: "muted small", text: "De er kryptert med passordet ditt. Skriv det inn én gang på denne enheten for å se og endre dem." }),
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
      ? `På: navn og kategori på dine private poster, og butikk og kvittering på kjøpene, er kryptert med passordet ditt.${sealKeys.has(me) ? "" : " Låst på denne enheten."}`
      : "Av. De andre i husstanden ser ikke dine private poster i appen, men de ligger lesbart i den delte databasen. Med et passord krypteres navn, kategori og hva som er kjøpt; beløpene står åpne, så summene går opp." }),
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
  const pw = (name, label) => el("label", { class: "field" }, el("span", { text: label }),
    el("input", { type: "password", name, autocomplete: name === "old" || mode === "unlock" || mode === "disable" ? "current-password" : "new-password", required: true }));
  const error = el("p", { class: "bad-text small", hidden: true, role: "alert" });
  const titles = { enable: "Lås private poster med passord", unlock: "Lås opp private poster", change: "Bytt passord", disable: "Slå av krypteringen" };
  const fields = {
    enable: [pw("pw", "Passord (minst 8 tegn)"), pw("pw2", "Skriv det en gang til")],
    unlock: [pw("pw", "Passord")],
    change: [pw("old", "Nåværende passord"), pw("pw", "Nytt passord (minst 8 tegn)"), pw("pw2", "Skriv det nye en gang til")],
    disable: [pw("pw", "Passord")],
  }[mode];
  const warn = mode === "enable" || mode === "change" ? el("p", { class: "seal-warn small" },
    el("b", { text: "Glemmer du passordet, er navnene på dine private poster borte for godt." }),
    " Ingen kan hente dem tilbake, heller ikke appen. Ta gjerne en kopi først: ",
    el("button", { type: "button", class: "btn-ghost small-btn", text: "Last ned databasefil",
      onclick: () => document.getElementById("exportDbBtn").click() })) : null;
  const submit = el("button", { type: "submit", class: "btn-primary", text: { enable: "Lås", unlock: "Lås opp", change: "Bytt", disable: "Slå av" }[mode] });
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
  el("h2", { text: titles[mode] }), warn, ...fields, error,
  el("div", { class: "dialog-actions" }, el("span", { class: "spacer" }),
    el("button", { type: "button", class: "btn-ghost", text: "Avbryt", onclick: () => d.close() }), submit));
  d.replaceChildren(form);
  d.showModal();
}

function initSeal() {
  sealReady = loadSealKeys().catch((e) => console.error("seal keys", e)).then(() => { if (sealKeys.size) render(); });
}
