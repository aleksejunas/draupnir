importScripts("./js/receiptqueue.js");

const CACHE_NAME = "draupnir-v176";
const NOTIFY_CACHE = "draupnir-notify"; // the bills the app wrote for notifications (notify.js)
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./vendor/sql-wasm.js",
  "./vendor/sql-wasm.wasm",
  "./js/amounts.js",
  "./js/db.js",
  "./js/sync.js",
  "./vendor/qrcode.js",
  "./js/household.js",
  "./js/export.js",
  "./js/vim.js",
  "./js/backup.js",
  "./js/bankimport.js",
  "./js/purchases.js",
  "./js/receipt.js",
  "./js/invoice.js",
  "./js/receiptqueue.js",
  "./vendor/anthropic-sdk.mjs",
  "./js/spar.js",
  "./js/loans.js",
  "./js/worth.js",
  "./js/whatsnew.js",
  "./js/privacy.js",
  "./js/transfer.js",
  "./js/seal.js",
  "./js/advance.js",
  "./js/cleanup.js",
  "./js/onboarding.js",
  "./js/owe.js",
  "./js/notify.js",
  "./js/manual.js",
  "./js/search.js",
  "./js/trends.js",
  "./js/fx.js",
  "./js/bank.js",
  "./js/applock.js",
  "./js/app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    // cache: "reload" bypasses the HTTP cache so all files come from the same version
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: "reload" }))),
      ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME && k !== NOTIFY_CACHE).map((k) => caches.delete(k)),
        ),
      ),
  );
  self.clients.claim();
});

// The app's own files come from this version's cache, all fetched together at
// install, so HTML and JS always belong to the same version. (Network-first with
// a timeout could mix them on a slow connection: a new app.js with an old
// index.html stopped the start-up.) A new version arrives as a new worker, and
// the page reloads into it (index.html). Anything else: network, cache offline.
self.addEventListener("fetch", (event) => {
  if (event.request.method === "POST" && new URL(event.request.url).pathname.endsWith("/share-receipt")) {
    event.respondWith(shareReceipt(event.request));
    return;
  }
  if (event.request.method !== "GET") return;
  // Never cache other origins (e.g. Dropbox)
  if (new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Navigations (also ?share=… and the like) get this version's index.html
    const cached = event.request.mode === "navigate"
      ? await cache.match("./index.html") || await cache.match("./")
      : await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(event.request, { cache: "no-cache" });
      if (res.ok && event.request.mode !== "navigate") cache.put(event.request, res.clone());
      return res;
    } catch (e) {
      return (await cache.match(event.request)) || Response.error();
    }
  })());
});

// Del → Draupnir on Android: the shared images go into the receipt queue, and
// the app opens and takes them from there
async function shareReceipt(request) {
  try {
    const form = await request.formData();
    for (const file of form.getAll("receipt")) {
      const pdf = file instanceof Blob && (file.type === "application/pdf" || /\.pdf$/i.test(file.name || ""));
      if (file instanceof Blob && (file.type.startsWith("image/") || pdf)) await ReceiptQueue.add(file, file.name || "");
    }
  } catch (e) {
    console.error("share-receipt", e);
  }
  return Response.redirect(new URL("./index.html?kvittering=delt", self.registration.scope).href, 303);
}

// ---- Bill notifications (notify.js writes the schedule) ----
// Android wakes the worker about once a day; it shows one notification for
// the bills today and tomorrow, once per day.

const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const krText = (n) => `${new Intl.NumberFormat("nb-NO").format(n)} kr`;

function billNotification(bills, today, tomorrow) {
  const line = (b) => `${b.name} ${b.estimate ? "≈ " : ""}${krText(b.amount)}${b.efaktura ? " (eFaktura – godkjenn)" : ""}`;
  const now = bills.filter((b) => b.date === today);
  const next = bills.filter((b) => b.date === tomorrow);
  if (!now.length && !next.length) return null;
  const parts = [];
  if (now.length) parts.push(`I dag: ${now.map(line).join(", ")}`);
  if (next.length) parts.push(`I morgen: ${next.map(line).join(", ")}`);
  const count = now.length + next.length;
  return {
    title: now.length ? (count === 1 ? "En regning trekkes i dag" : `${count} regninger i dag og i morgen`)
      : (count === 1 ? "En regning trekkes i morgen" : `${count} regninger trekkes i morgen`),
    body: parts.join("\n"),
  };
}

// Less left until payday than the limit (notify.js lowBalances): once per new figure
function lowNotification(low) {
  if (!low?.length) return null;
  return {
    title: low.length === 1 ? `Lite igjen på ${low[0].name}` : "Lite igjen til neste utbetaling",
    body: low.map((l) => `${l.name}: ${krText(l.left)} igjen til neste utbetaling (grensen er ${krText(l.limit)})`).join("\n"),
    key: low.map((l) => `${l.name}:${l.left}`).join("|"),
  };
}

async function notifyBills() {
  const cache = await caches.open(NOTIFY_CACHE);
  const res = await cache.match("./notify-schedule.json");
  if (!res) return;
  const data = await res.json();
  const now = new Date();
  const today = isoLocal(now);
  const low = lowNotification(data.low);
  if (!low) data.lowShown = ""; // above the limit again: the next time below is news
  if (low && data.lowShown !== low.key) {
    await self.registration.showNotification(low.title, { body: low.body, tag: "low-balance", icon: "icons/icon-192.png", data: { url: "./" } });
    data.lowShown = low.key;
  }
  const tomorrow = isoLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const n = data.shown === today ? null : billNotification(data.bills || [], today, tomorrow);
  if (n) {
    await self.registration.showNotification(n.title, { body: n.body, tag: "bills", icon: "icons/icon-192.png", data: { url: "./" } });
    data.shown = today;
  }
  await cache.put("./notify-schedule.json", new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }));
}

self.addEventListener("periodicsync", (event) => {
  if (event.tag === "bill-reminders") event.waitUntil(notifyBills());
});

// Tapping a notification opens the app (or brings it forward)
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (all.length) return all[0].focus();
    return self.clients.openWindow(new URL("./", self.registration.scope).href);
  })());
});
