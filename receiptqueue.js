// Receipt images waiting to be read and approved, kept on this device only
// (IndexedDB). The service worker adds the images shared to the app
// (Del → Draupnir); the app takes them out one at a time. Loaded both as a
// page script and with importScripts in sw.js, so it uses nothing else.

const ReceiptQueue = (() => {
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open("draupnir-receipts", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("queue", { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("queue", mode);
        const req = fn(tx.objectStore("queue"));
        tx.oncomplete = () => resolve(req?.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    add: (blob, name = "") => run("readwrite", (s) => s.add({ blob, name, added: Date.now() })),
    all: () => run("readonly", (s) => s.getAll()),
    count: () => run("readonly", (s) => s.count()),
    remove: (id) => run("readwrite", (s) => s.delete(id)),
  };
})();
