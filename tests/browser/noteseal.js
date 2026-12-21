// A private item's note is sealed with its name, and opened again with the key
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  const r = await page.evaluate(async () => {
    localStorage.setItem("draupnir-seen-version", "999");
    const kari = Store.savePerson ? Store.savePerson({ name: "Kari" }) : null;
    const pid = Store.people().find((p) => p.name === "Kari").id;
    Store.saveItem({ kind: "expense", name: "Gave", category: "Hemmelig", type: "fixed", mode: "bill", frequency: 1, amount: 100,
      person_id: pid, private: 1, note: "Bursdagsgave til Ola" });
    const id = Store.items().find((i) => i.name === "Gave").id;
    const k = await sealDeriveKey("passord123", crypto.getRandomValues(new Uint8Array(16)), 1000);
    const db = new Store.SQL.Database(Store.exportBytes());
    await sealIn(db, pid, { key: k, kid: "t1" });
    const sealed = queryAll(db, "SELECT name, note, sealed FROM items WHERE id = ?", [id])[0];
    sealKeys.set(pid, { key: k, kid: "t1" });
    const n = await openIn(db);
    const opened = queryAll(db, "SELECT name, note, sealed FROM items WHERE id = ?", [id])[0];
    return { sealedNote: sealed.note, sealedName: sealed.name, hasBlob: !!sealed.sealed, leaked: (sealed.sealed || "").includes("Bursdag"),
      n, openedNote: opened.note, openedName: opened.name };
  });
  await browser.close();
  console.log(JSON.stringify(r));
  assert.strictEqual(r.sealedNote, null);
  assert.strictEqual(r.sealedName, "Privat");
  assert.strictEqual(r.hasBlob, true);
  assert.strictEqual(r.leaked, false);
  assert.strictEqual(r.openedNote, "Bursdagsgave til Ola");
  assert.strictEqual(r.openedName, "Gave");
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
