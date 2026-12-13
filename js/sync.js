// Sync. The SQLite file is mirrored to a remote store; IndexedDB holds the local
// copy, so the app works offline. The merge is row-level (db.js).
//
// A remote store has the same shape whatever is behind it:
//   label, where             "Dropbox", "i Dropbox"
//   connected()
//   download()               -> { bytes, rev } (bytes null when there is none yet)
//   upload(bytes, rev)       -> false on conflict (someone wrote it since rev)
//   putFile(path, data, { autorename }) -> the path it got; null if it exists
//                               and autorename is off
//   getFile(path)            -> Blob
//   listFiles(dir)           -> file names in dir
//   deleteFile(path)
// Dropbox is one of them: Apps/draupnir/draupnir.sqlite, auth with PKCE.

// Create an "App folder" app named "draupnir" at dropbox.com/developers/apps
// and paste its App key here.
const DROPBOX_APP_KEY = "x0zrl78x27o53rd";
const TOKEN_KEY = "draupnir-dropbox";
const VERIFIER_KEY = "draupnir-dropbox-verifier";
const FILE_PATH = "/draupnir.sqlite";

let syncing = false;
let syncAgain = false;
let syncTimer = null;
let onRemoteChange = null; // set by the app: re-render after remote rows arrive

function getTokens() {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY));
  } catch {
    return null;
  }
}
function setTokens(t) {
  if (t) localStorage.setItem(TOKEN_KEY, JSON.stringify(t));
  else localStorage.removeItem(TOKEN_KEY);
}
function isConnectedDropbox() {
  return !!getTokens()?.refresh_token;
}

function setStatus(text) {
  document.getElementById("syncStatus").textContent = text;
}
function updateSyncButton() {
  document.getElementById("syncConnectBtn").textContent = isConnectedDropbox()
    ? "Koble fra Dropbox"
    : "Koble til Dropbox";
}

// ---- Login (OAuth PKCE, code pasted manually) ----

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// The URL is prepared up front: Safari blocks window.open after an await,
// so the tap itself must open Dropbox synchronously.
let authUrl = null;

async function prepareAuthUrl() {
  if (!DROPBOX_APP_KEY) return;
  // Reuse an existing verifier: iOS may restart the PWA while the user fetches
  // the code in Safari, and the code must match the verifier it was made for
  const verifier =
    localStorage.getItem(VERIFIER_KEY) ||
    base64url(crypto.getRandomValues(new Uint8Array(64)));
  const challenge = base64url(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  localStorage.setItem(VERIFIER_KEY, verifier);
  const params = new URLSearchParams({
    client_id: DROPBOX_APP_KEY,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    token_access_type: "offline",
  });
  authUrl = `https://www.dropbox.com/oauth2/authorize?${params}`;
  document.getElementById("syncAuthLink").href = authUrl;
}

function startConnect() {
  if (!DROPBOX_APP_KEY) {
    alert("Dropbox er ikke satt opp ennå: DROPBOX_APP_KEY mangler i sync.js.");
    return;
  }
  if (authUrl) window.open(authUrl, "_blank");
  else prepareAuthUrl();
  // The link in the box is a fallback if the window was blocked
  document.getElementById("syncConnect").hidden = false;
}

async function finishConnect(code) {
  const res = await fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: DROPBOX_APP_KEY,
      code_verifier: localStorage.getItem(VERIFIER_KEY) || "",
    }),
  });
  if (!res.ok) throw new Error("Koden ble ikke godtatt");
  const data = await res.json();
  setTokens({
    refresh_token: data.refresh_token,
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
  });
  localStorage.removeItem(VERIFIER_KEY);
}

async function disconnect() {
  const tokens = getTokens();
  setTokens(null);
  updateSyncButton();
  setStatus("Dropbox: ikke tilkoblet");
  prepareAuthUrl();
  try {
    await fetch("https://api.dropboxapi.com/2/auth/token/revoke", {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
  } catch {}
}

async function getAccessToken() {
  const tokens = getTokens();
  if (tokens.access_token && Date.now() < tokens.expires_at) {
    return tokens.access_token;
  }
  const res = await fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: DROPBOX_APP_KEY,
    }),
  });
  if (res.status === 400 || res.status === 401) {
    // Access was revoked – local data is left untouched
    setTokens(null);
    throw new Error("Dropbox-tilgangen er utløpt, koble til på nytt");
  }
  if (!res.ok) throw await apiError("token", res);
  const data = await res.json();
  setTokens({
    ...tokens,
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
  });
  return data.access_token;
}

// Dropbox explains the error in the body – include it in the message
async function apiError(what, res) {
  const text = await res.text().catch(() => "");
  return new Error(`${what} ${res.status}: ${text.slice(0, 200)}`);
}

// ---- File operations ----

async function dropboxDownload(token) {
  const res = await fetch("https://content.dropboxapi.com/2/files/download", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Dropbox-API-Arg": JSON.stringify({ path: FILE_PATH }),
    },
  });
  if (res.status === 409) {
    const err = await res.json().catch(() => ({}));
    if (err.error_summary?.startsWith("path/not_found")) {
      return { bytes: null, rev: null };
    }
    throw new Error(err.error_summary || "nedlasting feilet");
  }
  if (!res.ok) throw await apiError("nedlasting", res);
  const meta = JSON.parse(res.headers.get("dropbox-api-result"));
  return { bytes: new Uint8Array(await res.arrayBuffer()), rev: meta.rev };
}

// Returns false on conflict (someone else wrote the file since we read it)
async function dropboxUpload(token, bytes, rev) {
  const res = await fetch("https://content.dropboxapi.com/2/files/upload", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      "Dropbox-API-Arg": JSON.stringify({
        path: FILE_PATH,
        mode: rev ? { ".tag": "update", update: rev } : "add",
        mute: true,
      }),
    },
    body: bytes,
  });
  if (res.status === 409) return false;
  if (!res.ok) throw await apiError("opplasting", res);
  return true;
}

// Any other file in the app folder (receipt images). Dropbox-API-Arg is an
// HTTP header, so non-ASCII characters must be escaped
const dropboxArg = (arg) => JSON.stringify(arg).replace(/[\u007f-\uffff]/g,
  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

async function dropboxCall(endpoint, args) {
  const token = await getAccessToken();
  const res = await fetch(`https://api.dropboxapi.com/2/${endpoint}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (res.status === 409) {
    const err = await res.json().catch(() => ({}));
    return { notFound: err.error_summary?.includes("not_found"), error: err.error_summary };
  }
  if (!res.ok) throw await apiError(endpoint, res);
  return res.json();
}

const DropboxRemote = {
  label: "Dropbox",
  where: "i Dropbox",
  connected: isConnectedDropbox,
  async download() {
    return dropboxDownload(await getAccessToken());
  },
  async upload(bytes, rev) {
    return dropboxUpload(await getAccessToken(), bytes, rev);
  },
  // Dropbox renames the file if the name is taken and autorename is on
  async putFile(path, data, { autorename = false } = {}) {
    const token = await getAccessToken();
    const res = await fetch("https://content.dropboxapi.com/2/files/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
        "Dropbox-API-Arg": dropboxArg({ path, mode: "add", autorename, mute: true }),
      },
      body: data,
    });
    if (res.status === 409 && !autorename) return null;
    if (!res.ok) throw await apiError("opplasting", res);
    return (await res.json()).path_display;
  },
  async getFile(path) {
    const token = await getAccessToken();
    const res = await fetch("https://content.dropboxapi.com/2/files/download", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Dropbox-API-Arg": dropboxArg({ path }) },
    });
    if (!res.ok) throw await apiError("nedlasting", res);
    return res.blob();
  },
  async listFiles(dir) {
    const names = [];
    let res = await dropboxCall("files/list_folder", { path: dir });
    while (res && !res.notFound && !res.error) {
      for (const e of res.entries) if (e[".tag"] === "file") names.push(e.name);
      if (!res.has_more) break;
      res = await dropboxCall("files/list_folder/continue", { cursor: res.cursor });
    }
    return names;
  },
  async deleteFile(path) {
    await dropboxCall("files/delete_v2", { path });
  },
};

// The stores in order of preference; the first connected one is used
const REMOTES = [DropboxRemote];
function activeRemote() {
  return REMOTES.find((r) => r.connected()) || null;
}
function isConnected() {
  return !!activeRemote();
}
// A stored file's path says where it is: "hus:…" in the household, else Dropbox
function remoteFor(path) {
  return REMOTES.find((r) => r.owns?.(path)) || DropboxRemote;
}

// ---- Sync ----

async function sync() {
  const store = activeRemote();
  if (!store) return;
  if (syncing) {
    syncAgain = true;
    return;
  }
  syncing = true;
  setStatus(`${store.label}: synker…`);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const remote = await store.download();
      let mustUpload = true;
      if (remote.bytes) {
        const result = Store.mergeBytes(await openBytes(remote.bytes));
        if (result.changed && onRemoteChange) onRemoteChange();
        mustUpload = result.dstHasNewer;
      }
      if (!mustUpload) break;
      if (await store.upload(await sealBytes(Store.exportBytes()), remote.rev)) break;
      if (attempt === 2) throw new Error("konflikt, prøver igjen senere");
    }
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    setStatus(`${store.label}: synket ${hh}:${mm}`);
    Backup.auto();
  } catch (e) {
    console.error("Sync failed:", e);
    setStatus(
      navigator.onLine
        ? `${store.label}: feil – ${e.message}`
        : `${store.label}: offline – synker senere`,
    );
  } finally {
    syncing = false;
    updateSyncButton();
    if (syncAgain) {
      syncAgain = false;
      sync();
    }
  }
}

function scheduleSync() {
  if (!isConnected()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, 1500);
}

function initSync(onChange) {
  onRemoteChange = onChange;
  document.getElementById("syncConnectBtn").addEventListener("click", () => {
    if (isConnectedDropbox()) {
      const msg = "Koble fra Dropbox? Dataene blir liggende både her og i Dropbox.";
      if (confirm(msg)) disconnect();
    } else {
      startConnect();
    }
  });
  document.getElementById("syncCodeBtn").addEventListener("click", async () => {
    const code = document.getElementById("syncCode").value.trim();
    if (!code) return;
    try {
      await finishConnect(code);
      document.getElementById("syncConnect").hidden = true;
      document.getElementById("syncCode").value = "";
      updateSyncButton();
      sync();
    } catch (e) {
      alert(e.message);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") sync();
  });
  window.addEventListener("online", sync);

  updateSyncButton();
  if (isConnected()) sync();
  else {
    setStatus(
      DROPBOX_APP_KEY ? "Dropbox: ikke tilkoblet" : "Lagres bare på denne enheten",
    );
    prepareAuthUrl();
  }
}
