importScripts("./receiptqueue.js");

const CACHE_NAME = "draupnir-v96";
const NOTIFY_CACHE = "draupnir-notify"; // the bills the app wrote for notifications (notify.js)
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./vendor/sql-wasm.js",
  "./vendor/sql-wasm.wasm",
  "./db.js",
  "./sync.js",
  "./vendor/qrcode.js",
  "./household.js",
  "./export.js",
  "./vim.js",
  "./backup.js",
  "./bankimport.js",
  "./purchases.js",
  "./receipt.js",
  "./receiptqueue.js",
  "./vendor/anthropic-sdk.mjs",
  "./spar.js",
  "./onboarding.js",
  "./owe.js",
  "./notify.js",
  "./manual.js",
  "./applock.js",
  "./app.js",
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

// Network-first: always fetch a fresh version when online, so HTML and JS are
// never mixed from different versions. The cache is used offline or when the
// network takes more than 3 seconds.
self.addEventListener("fetch", (event) => {
  if (event.request.method === "POST" && new URL(event.request.url).pathname.endsWith("/share-receipt")) {
    event.respondWith(shareReceipt(event.request));
    return;
  }
  if (event.request.method !== "GET") return;
  // Never cache other origins (e.g. Dropbox)
  if (new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const network = fetch(event.request, { cache: "no-cache" }).then(
        (res) => {
          if (res.ok) cache.put(event.request, res.clone());
          return res;
        },
      );
      const cached = await cache.match(event.request);
      if (!cached) return network;
      const timeout = new Promise((resolve) =>
        setTimeout(() => resolve(cached), 3000),
      );
      return Promise.race([network.catch(() => cached), timeout]);
    }),
  );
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

async function notifyBills() {
  const cache = await caches.open(NOTIFY_CACHE);
  const res = await cache.match("./notify-schedule.json");
  if (!res) return;
  const data = await res.json();
  const now = new Date();
  const today = isoLocal(now);
  if (data.shown === today) return;
  const tomorrow = isoLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const n = billNotification(data.bills || [], today, tomorrow);
  if (!n) return;
  await self.registration.showNotification(n.title, { body: n.body, tag: "bills", icon: "icons/icon-192.png", data: { url: "./" } });
  data.shown = today;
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
