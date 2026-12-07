// App lock: a PIN, and optionally the phone's fingerprint (a passkey, WebAuthn),
// before the app shows anything. Per device, in localStorage; never synced.
//
// It stops someone who picks up the phone and opens the app. It does not
// encrypt the data in the browser's storage – the phone's own lock does that.
//
//   draupnir-lock = { salt, hash, credId?, keep }   keep: minutes the app stays
//                                                   open after you leave it
//   draupnir-lock-until = time (ms) the app may open again without unlocking

const LOCK_KEY = "draupnir-lock";
const LOCK_UNTIL_KEY = "draupnir-lock-until";
const KEEP_CHOICES = [0, 1, 5, 15, 60];
const PIN_ROUNDS = 150000;

let locked = false;
let pinFails = 0;
let pinWaitUntil = 0;
let fingerPending = false;

function lockSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LOCK_KEY));
    return s?.hash ? s : null;
  } catch {
    return null;
  }
}
function saveLockSettings(s) {
  if (s) localStorage.setItem(LOCK_KEY, JSON.stringify(s));
  else localStorage.removeItem(LOCK_KEY);
}

const lockB64 = {
  encode: (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  decode: (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4)), (c) => c.charCodeAt(0)),
};

async function pinHash(pin, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: lockB64.decode(salt), iterations: PIN_ROUNDS }, key, 256);
  return lockB64.encode(bits);
}

async function pinMatches(pin) {
  const s = lockSettings();
  return !!s && (await pinHash(pin, s.salt)) === s.hash;
}

const validPin = (pin) => /^\d{4,8}$/.test(pin);

// ---- Fingerprint (a passkey that only lives on this phone) ----

async function fingerprintAvailable() {
  try {
    return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

async function registerFingerprint() {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: "Draupnir" },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "draupnir-applas", displayName: "Draupnir applås" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      timeout: 60000,
    },
  });
  return lockB64.encode(cred.rawId);
}

// The phone asks for the fingerprint (or its own screen lock); true if given
async function checkFingerprint() {
  const s = lockSettings();
  if (!s?.credId) return false;
  try {
    const res = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: lockB64.decode(s.credId) }],
        userVerification: "required",
        timeout: 60000,
      },
    });
    return !!res && new Uint8Array(res.response.authenticatorData)[32] % 8 >= 4; // UV flag
  } catch {
    return false;
  }
}

// ---- Locking ----

const lockDialog = () => document.getElementById("lockDialog");

function lockNow() {
  if (!lockSettings() || locked) return;
  locked = true;
  document.body.classList.add("app-locked");
  const d = lockDialog();
  const input = document.getElementById("lockPin");
  input.value = "";
  document.getElementById("lockError").hidden = true;
  document.getElementById("lockFingerBtn").hidden = !lockSettings().credId;
  if (!d.open) d.showModal();
  // Opened on top of any other dialog, so it stays in front
  if (!document.hidden && lockSettings().credId) unlockWithFingerprint();
  else input.focus();
}

function unlock() {
  locked = false;
  pinFails = 0;
  localStorage.removeItem(LOCK_UNTIL_KEY);
  document.body.classList.remove("app-locked");
  lockDialog().close();
}

// One request at a time: the phone refuses a second while one is open
async function unlockWithFingerprint() {
  if (fingerPending) return;
  fingerPending = true;
  try {
    if (await checkFingerprint()) unlock();
    else document.getElementById("lockPin").focus();
  } finally {
    fingerPending = false;
  }
}

async function unlockWithPin() {
  const input = document.getElementById("lockPin");
  const error = document.getElementById("lockError");
  const wait = Math.ceil((pinWaitUntil - Date.now()) / 1000);
  if (wait > 0) {
    error.textContent = `For mange feil. Vent ${wait} sekunder.`;
    error.hidden = false;
    return;
  }
  if (await pinMatches(input.value)) {
    unlock();
    return;
  }
  pinFails++;
  // After five wrong tries: wait 30 s, then 60 s, …
  if (pinFails >= 5) pinWaitUntil = Date.now() + 30000 * (pinFails - 4);
  error.textContent = pinFails >= 5 ? "Feil PIN. Vent litt før du prøver igjen." : "Feil PIN";
  error.hidden = false;
  input.value = "";
  input.focus();
}

// Leaving the app: with «med en gang» it locks at once (so the app switcher
// shows nothing); otherwise it may open again without unlocking for a while
function onLockVisibility() {
  const s = lockSettings();
  if (!s) return;
  if (locked) {
    // Locked while away: ask for the fingerprint when back
    if (!document.hidden && s.credId) unlockWithFingerprint();
    return;
  }
  if (document.hidden) {
    if (!s.keep) lockNow();
    else localStorage.setItem(LOCK_UNTIL_KEY, String(Date.now() + s.keep * 60000));
    return;
  }
  const until = Number(localStorage.getItem(LOCK_UNTIL_KEY) || 0);
  if (until && Date.now() > until) lockNow();
  else localStorage.removeItem(LOCK_UNTIL_KEY);
}

// ---- Settings ----

function renderAppLock() {
  const s = lockSettings();
  document.getElementById("lockOffBox").hidden = !!s;
  document.getElementById("lockOnBox").hidden = !s;
  if (!s) return;
  document.getElementById("lockKeep").value = String(s.keep);
  document.getElementById("lockFingerToggle").textContent = s.credId ? "Slå av fingeravtrykk" : "Bruk fingeravtrykk også";
  fingerprintAvailable().then((ok) => { document.getElementById("lockFingerToggle").hidden = !ok && !s.credId; });
}

// Two prompts for a new PIN; null if cancelled
function askNewPin() {
  const pin = prompt("Velg en PIN-kode (4–8 sifre)");
  if (pin === null) return null;
  if (!validPin(pin)) {
    alert("PIN-koden må være 4–8 sifre.");
    return null;
  }
  if (prompt("Skriv PIN-koden en gang til") !== pin) {
    alert("PIN-kodene var ikke like. Prøv igjen.");
    return null;
  }
  return pin;
}

async function confirmPin(what) {
  const pin = prompt(`Skriv PIN-koden for å ${what}`);
  if (pin === null) return false;
  if (await pinMatches(pin)) return true;
  alert("Feil PIN");
  return false;
}

async function turnLockOn() {
  const pin = askNewPin();
  if (!pin) return;
  const salt = lockB64.encode(crypto.getRandomValues(new Uint8Array(16)));
  saveLockSettings({ salt, hash: await pinHash(pin, salt), keep: 5 });
  if (await fingerprintAvailable() && confirm("Låse opp med fingeravtrykk også? PIN-koden virker fortsatt.")) await addFingerprint();
  renderAppLock();
  showToast("Applåsen er på");
}

async function addFingerprint() {
  try {
    saveLockSettings({ ...lockSettings(), credId: await registerFingerprint() });
    return true;
  } catch (e) {
    console.warn("fingerprint", e);
    alert("Fikk ikke lagt til fingeravtrykk. PIN-koden virker.");
    return false;
  }
}

function initAppLock() {
  document.getElementById("lockOnBtn").addEventListener("click", turnLockOn);
  document.getElementById("lockOffBtn").addEventListener("click", async () => {
    if (!(await confirmPin("slå av applåsen"))) return;
    saveLockSettings(null);
    localStorage.removeItem(LOCK_UNTIL_KEY);
    renderAppLock();
    showToast("Applåsen er av");
  });
  document.getElementById("lockPinBtn").addEventListener("click", async () => {
    if (!(await confirmPin("endre den"))) return;
    const pin = askNewPin();
    if (!pin) return;
    const salt = lockB64.encode(crypto.getRandomValues(new Uint8Array(16)));
    saveLockSettings({ ...lockSettings(), salt, hash: await pinHash(pin, salt) });
    showToast("Ny PIN-kode lagret");
  });
  document.getElementById("lockFingerToggle").addEventListener("click", async () => {
    const s = lockSettings();
    if (s.credId) {
      const { credId, ...rest } = s;
      saveLockSettings(rest);
    } else if (!(await addFingerprint())) {
      return;
    }
    renderAppLock();
  });
  document.getElementById("lockKeep").addEventListener("change", (e) => {
    saveLockSettings({ ...lockSettings(), keep: Number(e.target.value) });
  });
  document.getElementById("lockForm").addEventListener("submit", (e) => {
    e.preventDefault();
    unlockWithPin();
  });
  document.getElementById("lockFingerBtn").addEventListener("click", unlockWithFingerprint);
  // Esc must not close the lock
  lockDialog().addEventListener("cancel", (e) => e.preventDefault());
  document.addEventListener("visibilitychange", onLockVisibility);
  renderAppLock();
  // Starting up: locked, unless it was left less than «keep» minutes ago
  const until = Number(localStorage.getItem(LOCK_UNTIL_KEY) || 0);
  if (lockSettings() && !(until && Date.now() <= until)) lockNow();
}
