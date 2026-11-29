// Backups: a copy of the database once a day, on this device (IndexedDB) and in
// Dropbox (/backups) when connected. Every copy from the last DAILY_DAYS days is
// kept, plus the first copy of each month for a chosen number of months.
// Restoring replaces the current data on all devices (Store.restoreFrom).

const DAILY_DAYS = 14;
const RETENTION_KEY = "draupnir-backup-months";
const REMOTE_DIR = "/backups";
const KIND_LABEL = { auto: "", manual: "nødkopi", prerestore: "før gjenoppretting" };

// Backup names: 2026-11-29T14-20 + optional "-manual" / "-prerestore"
function backupName(kind, date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}-${p(date.getMinutes())}`;
  return kind === "auto" ? stamp : `${stamp}-${kind}`;
}
function parseBackupName(name) {
  const m = /^(?:draupnir-)?(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})(?:-(manual|prerestore))?(?:\.sqlite)?$/.exec(name);
  return m ? { name, date: m[1], time: `${m[2]}:${m[3]}`, kind: m[4] || "auto" } : null;
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Which backups to keep: everything from the last DAILY_DAYS days, and the
// earliest backup of each month inside the retention window (Infinity = forever)
function backupsToKeep(names, today, months) {
  const parsed = names.map(parseBackupName).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  const keep = new Set();
  const todayMs = Date.parse(today);
  for (const b of parsed) {
    if (todayMs - Date.parse(b.date) < DAILY_DAYS * 86400000) keep.add(b.name);
  }
  const oldest = Number.isFinite(months) ? shiftMonth(today.slice(0, 7), -months) : "";
  const seenMonths = new Set();
  for (const b of parsed) {
    const month = b.date.slice(0, 7);
    if (month > oldest && !seenMonths.has(month)) {
      seenMonths.add(month);
      keep.add(b.name);
    }
  }
  return keep;
}

const Backup = {
  retentionMonths() {
    const v = localStorage.getItem(RETENTION_KEY);
    return v === "all" ? Infinity : Number(v) || 12;
  },

  today() {
    return backupName("auto").slice(0, 10);
  },

  // ---- This device ----

  async localNames() {
    return (await idbRequest("readonly", (s) => s.getAllKeys(), IDB_BACKUPS)).map(String);
  },
  saveLocal(name, bytes) {
    return idbRequest("readwrite", (s) => s.put(bytes, name), IDB_BACKUPS);
  },
  loadLocal(name) {
    return idbRequest("readonly", (s) => s.get(name), IDB_BACKUPS);
  },
  async pruneLocal() {
    const names = await this.localNames();
    const keep = backupsToKeep(names, this.today(), this.retentionMonths());
    for (const name of names) {
      if (!keep.has(name)) await idbRequest("readwrite", (s) => s.delete(name), IDB_BACKUPS);
    }
  },

  // ---- Dropbox ----

  async remoteCall(endpoint, args) {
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
  },
  async remoteNames() {
    const names = [];
    let res = await this.remoteCall("files/list_folder", { path: REMOTE_DIR });
    while (res && !res.notFound && !res.error) {
      for (const e of res.entries) {
        if (e[".tag"] === "file") names.push(e.name.replace(/^draupnir-/, "").replace(/\.sqlite$/, ""));
      }
      if (!res.has_more) break;
      res = await this.remoteCall("files/list_folder/continue", { cursor: res.cursor });
    }
    return names;
  },
  async saveRemote(name, bytes) {
    const token = await getAccessToken();
    const res = await fetch("https://content.dropboxapi.com/2/files/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
        "Dropbox-API-Arg": JSON.stringify({ path: `${REMOTE_DIR}/draupnir-${name}.sqlite`, mode: "add", mute: true }),
      },
      body: bytes,
    });
    // 409: a backup with this name already exists – another device made it
    if (!res.ok && res.status !== 409) throw await apiError("backup", res);
  },
  async loadRemote(name) {
    const token = await getAccessToken();
    const res = await fetch("https://content.dropboxapi.com/2/files/download", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Dropbox-API-Arg": JSON.stringify({ path: `${REMOTE_DIR}/draupnir-${name}.sqlite` }),
      },
    });
    if (!res.ok) throw await apiError("nedlasting av kopi", res);
    return new Uint8Array(await res.arrayBuffer());
  },
  async pruneRemote() {
    const names = await this.remoteNames();
    const keep = backupsToKeep(names, this.today(), this.retentionMonths());
    for (const name of names) {
      if (!keep.has(name)) {
        await this.remoteCall("files/delete_v2", { path: `${REMOTE_DIR}/draupnir-${name}.sqlite` });
      }
    }
  },

  // ---- Making copies ----

  // Once a day, after start-up and after each sync. Empty databases are skipped.
  async auto() {
    if (!Store.items().length) return;
    const today = this.today();
    try {
      if (!(await this.localNames()).some((n) => n.startsWith(today))) {
        await this.saveLocal(backupName("auto"), Store.exportBytes());
      }
      await this.pruneLocal();
    } catch (e) {
      console.error("Local backup failed:", e);
    }
    if (!isConnected() || localStorage.getItem("draupnir-remote-backup") === today) return;
    try {
      const remote = await this.remoteNames();
      if (!remote.some((n) => n.startsWith(today))) {
        await this.saveRemote(backupName("auto"), Store.exportBytes());
      }
      await this.pruneRemote();
      localStorage.setItem("draupnir-remote-backup", today);
    } catch (e) {
      console.error("Dropbox backup failed:", e);
    }
    this.renderList();
  },

  // Copy everywhere right now; the emergency button also downloads the file
  async now(kind) {
    const bytes = Store.exportBytes();
    const name = backupName(kind);
    await this.saveLocal(name, bytes);
    let remote = false;
    if (isConnected()) {
      try {
        await this.saveRemote(name, bytes);
        remote = true;
      } catch (e) {
        console.error("Dropbox backup failed:", e);
      }
    }
    return { name, bytes, remote };
  },

  async panic() {
    const { name, bytes, remote } = await this.now("manual");
    downloadBlob(new Blob([bytes], { type: "application/octet-stream" }), `draupnir-${name}.sqlite`);
    showToast(remote ? "Kopi lagret her, i Dropbox og som fil" : "Kopi lagret her og som fil");
    this.renderList();
  },

  async restore(source, name) {
    const b = parseBackupName(name);
    const when = `${formatBackupDate(b)}`;
    const msg = `Gjenopprette fra ${when}?\n\nAlt som er endret etter dette blir erstattet – på alle enhetene. ` +
      "Det tas en kopi av slik det er nå først, så du kan angre.";
    if (!confirm(msg)) return;
    try {
      if (isConnected()) await sync(); // bring in other devices' changes so they're replaced too
      await this.now("prerestore");
      const bytes = source === "remote" ? await this.loadRemote(name) : await this.loadLocal(name);
      await Store.restoreFrom(bytes);
      render();
      if (isConnected()) await sync();
      showToast(`Gjenopprettet fra ${when}`);
    } catch (e) {
      console.error(e);
      alert(`Gjenoppretting feilet: ${e.message}`);
    }
    this.renderList();
  },

  // ---- UI ----

  async renderList() {
    const box = document.getElementById("backupList");
    if (!box) return;
    const section = (title, source, names) => {
      const list = names.map(parseBackupName).filter(Boolean)
        .sort((a, b) => b.name.localeCompare(a.name));
      return [
        el("div", { class: "price-head" }, el("span", { text: title }), el("span", { text: `${list.length} kopier` })),
        ...(list.length ? list : [null]).map((b) => b
          ? el("div", { class: "backup-row" },
            el("span", { text: formatBackupDate(b) }),
            el("span", { class: "muted", text: KIND_LABEL[b.kind] }),
            el("button", { type: "button", class: "btn-ghost", text: "Gjenopprett",
              onclick: () => this.restore(source, b.name) }))
          : el("p", { class: "muted small", text: "Ingen kopier ennå." })),
      ];
    };
    const parts = section("På denne enheten", "local", await this.localNames().catch(() => []));
    if (isConnected()) {
      const remote = await this.remoteNames().catch(() => null);
      parts.push(...(remote ? section("I Dropbox", "remote", remote)
        : [el("p", { class: "muted small", text: "Fikk ikke hentet kopiene i Dropbox." })]));
    }
    box.replaceChildren(...parts);
  },

  init() {
    const select = document.getElementById("backupMonths");
    select.value = localStorage.getItem(RETENTION_KEY) || "12";
    select.addEventListener("change", async () => {
      localStorage.setItem(RETENTION_KEY, select.value);
      localStorage.removeItem("draupnir-remote-backup"); // prune again with the new setting
      await this.auto();
      this.renderList();
    });
    document.getElementById("panicBtn").addEventListener("click", () => this.panic());
    this.auto().then(() => this.renderList());
  },
};

function formatBackupDate(b) {
  const [y, m, d] = b.date.split("-").map(Number);
  return `${d}. ${MONTH_NAMES[m - 1].slice(0, 3)}. ${y} kl. ${b.time.replace(":", ".")}`;
}

if (typeof module !== "undefined") module.exports = { backupsToKeep, parseBackupName, backupName };
