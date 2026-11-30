// Receipt images kept on this device only (IndexedDB), in two lists:
// - ReceiptQueue: images shared to the app (Del → Draupnir) that are still to
//   be read and approved. The service worker adds them; the app takes them out
//   one at a time.
// - ReceiptUploads: images of saved purchases waiting to go to Dropbox.
// Loaded both as a page script and with importScripts in sw.js, so it uses
// nothing else. Each list has its own database, so neither needs a version bump.

function idbList(dbName, store, keyPath, autoIncrement) {
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(store, { keyPath, autoIncrement });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req?.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    put: (entry) => run("readwrite", (s) => s.put(entry)),
    all: () => run("readonly", (s) => s.getAll()),
    count: () => run("readonly", (s) => s.count()),
    remove: (key) => run("readwrite", (s) => s.delete(key)),
  };
}

const ReceiptQueue = (() => {
  const list = idbList("draupnir-receipts", "queue", "id", true);
  return { ...list, add: (blob, name = "") => list.put({ blob, name, added: Date.now() }) };
})();

// { receiptId, blob, path (wanted Dropbox path), added }
const ReceiptUploads = idbList("draupnir-receipt-uploads", "uploads", "receiptId", false);
