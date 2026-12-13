// Notifications about bills, the day before and on the day, without a server.
// The app writes the coming bills to a small file in the Cache Storage; the
// service worker reads it when Android wakes it (Periodic Background Sync,
// about once a day, installed app in Chrome only) and shows one notification.
// Nothing leaves the phone. Per device: localStorage["draupnir-notify"] = "on".

const NOTIFY_ON_KEY = "draupnir-notify";
const NOTIFY_CACHE = "draupnir-notify"; // also in sw.js
const NOTIFY_FILE = "./notify-schedule.json";
const NOTIFY_TAG = "bill-reminders";
const NOTIFY_DAYS = 35; // so reminders still come if the app isn't opened for a while

const notifyOn = () => localStorage.getItem(NOTIFY_ON_KEY) === "on";

// The bills from today on: the ones this device's person sees (not someone
// else's private ones). { date, name, amount, estimate, efaktura }
function billSchedule() {
  const today = isoDate(new Date());
  const items = Store.items().filter((it) => it.kind === "expense" && !isHiddenPrivate(it));
  return paymentsBetween(items, addDays(today, -1), addDays(today, NOTIFY_DAYS))
    .map((p) => ({ date: p.date, name: p.it.name, amount: p.amount, estimate: !!p.estimate || !!p.it.currency, efaktura: p.it.pay_method === "efaktura" }));
}

// Spending accounts with less left until payday than the limit: { name, left, limit }
function lowBalances() {
  const limit = lowBalanceLimit();
  if (limit === null) return [];
  return spendingAccounts().filter(accountVisible).map((a) => ({ a, f: paydayFigures(a) }))
    .filter(({ f }) => belowLimit(f.left)).map(({ a, f }) => ({ name: a.name, left: Math.round(f.left), limit }));
}

let notifyWritten = "";
async function writeNotifySchedule() {
  if (!("caches" in window)) return;
  const cache = await caches.open(NOTIFY_CACHE);
  if (!notifyOn()) {
    notifyWritten = "";
    await cache.delete(NOTIFY_FILE);
    return;
  }
  const bills = billSchedule();
  const low = lowBalances();
  const key = JSON.stringify({ bills, low });
  if (key === notifyWritten) return;
  // Keep what the service worker has already shown
  const old = await cache.match(NOTIFY_FILE).then((r) => r?.json()).catch(() => null);
  await cache.put(NOTIFY_FILE, new Response(JSON.stringify({ bills, low, shown: old?.shown || "", lowShown: old?.lowShown || "" }),
    { headers: { "Content-Type": "application/json" } }));
  notifyWritten = key;
}

let notifyTimer = null;
function scheduleNotifyWrite() {
  renderLowBalance();
  if (!notifyOn()) return;
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => writeNotifySchedule().catch((e) => console.warn("notify schedule", e)), 1500);
}

// What works on this device: "ok" | "nobg" (shown only when the app runs) | "none"
async function notifySupport() {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return "none";
  const reg = await navigator.serviceWorker.ready;
  if (!("periodicSync" in reg)) return "nobg";
  try {
    const p = await navigator.permissions.query({ name: "periodic-background-sync" });
    return p.state === "granted" ? "ok" : "nobg";
  } catch {
    return "nobg";
  }
}

async function turnNotifyOn() {
  if (!("Notification" in window)) {
    alert("Denne nettleseren kan ikke vise varsler.");
    return;
  }
  if ((await Notification.requestPermission()) !== "granted") {
    alert("Varsler er ikke tillatt. Slå dem på for appen i telefonens innstillinger, og prøv igjen.");
    return;
  }
  localStorage.setItem(NOTIFY_ON_KEY, "on");
  await writeNotifySchedule();
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.periodicSync?.register(NOTIFY_TAG, { minInterval: 12 * 3600 * 1000 });
  } catch (e) {
    console.warn("periodic sync", e);
  }
  renderNotify();
  showToast("Varsler om regninger er på");
}

async function turnNotifyOff() {
  localStorage.removeItem(NOTIFY_ON_KEY);
  await writeNotifySchedule();
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.periodicSync?.unregister(NOTIFY_TAG);
  } catch { /* nothing registered */ }
  renderNotify();
  showToast("Varsler om regninger er av");
}

// The same text the service worker shows (sw.js billNotification)
async function sendTestNotification() {
  const reg = await navigator.serviceWorker.ready;
  const today = isoDate(new Date());
  const next = billSchedule().filter((b) => b.date >= today).slice(0, 3);
  const body = next.length
    ? next.map((b) => `${shortDate(b.date)}: ${b.name} ${b.estimate ? "≈ " : ""}${kr(b.amount)}${b.efaktura ? " (eFaktura – godkjenn)" : ""}`).join("\n")
    : "Ingen regninger de neste ukene.";
  await reg.showNotification("Testvarsel fra Draupnir", { body, tag: "bills-test", icon: "icons/icon-192.png" });
}

async function renderNotify() {
  const on = notifyOn();
  document.getElementById("notifyOnBtn").hidden = on;
  document.getElementById("notifyOnBox").hidden = !on;
  const status = document.getElementById("notifyStatus");
  if (!on) { status.textContent = ""; return; }
  const support = await notifySupport();
  status.textContent = support === "ok"
    ? "På. Telefonen sjekker omtrent én gang i døgnet – når, bestemmer Chrome. Bruker du appen sjelden, kan det gå lenger mellom."
    : support === "nobg"
      ? "Delvis: denne nettleseren lar ikke appen sjekke i bakgrunnen, så varslene kommer bare når du åpner appen. I Chrome på Android kommer de også når appen er lukket, når den er installert på hjemskjermen derfra. Har du nettopp installert den, slå varsler av og på igjen."
      : "Denne nettleseren kan ikke vise varsler.";
}

// The limit field (shown whether notifications are on or not: the card warns too)
function renderLowBalance() {
  const input = document.getElementById("lowBalanceLimit");
  if (document.activeElement !== input) input.value = lowBalanceLimit() ?? "";
}

function initNotify() {
  const input = document.getElementById("lowBalanceLimit");
  input.addEventListener("change", () => {
    const n = parseAmount(input.value);
    const limit = input.value.trim() === "" ? null : Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
    if (limit === undefined) { input.classList.add("invalid"); return; }
    input.classList.remove("invalid");
    Store.setSetting("low_balance", limit === null ? null : { limit }, limit === null ? "Fjernet grensen for lav saldo" : `Grense for lav saldo: ${kr(limit)}`);
    render();
  });
  renderLowBalance();
  document.getElementById("notifyOnBtn").addEventListener("click", turnNotifyOn);
  document.getElementById("notifyOffBtn").addEventListener("click", turnNotifyOff);
  document.getElementById("notifyTestBtn").addEventListener("click", () => sendTestNotification().catch((e) => alert(`Fikk ikke sendt: ${e.message}`)));
  renderNotify().catch(() => {});
  scheduleNotifyWrite();
}
