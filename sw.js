importScripts("./receiptqueue.js");

const CACHE_NAME = "draupnir-v94";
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
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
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
