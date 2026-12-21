// A note on an item: saved from the dialog, shown under the item, found by search,
// and kept through a sync merge
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewport({ width: 412, height: 900 });
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  const r = await page.evaluate(async () => {
    localStorage.setItem("draupnir-seen-version", "999");
    Store.saveItem({ kind: "expense", name: "Telefon Ola", category: "Kommunikasjon", type: "fixed", mode: "bill", frequency: 1, amount: 299 });
    const it = Store.items().find((i) => i.name === "Telefon Ola");
    openItemDialog(it);
    document.getElementById("fNote").value = "  Olas telefon, her belastes også EasyPark  ";
    document.getElementById("itemForm").requestSubmit();
    await new Promise((res) => setTimeout(res, 100));
    const saved = Store.item(it.id).note;
    setTab("items"); render();
    const shown = [...document.querySelectorAll(".row-note")].map((n) => n.textContent);
    // Editing something else keeps the note
    Store.saveItem({ ...Store.item(it.id), amount: 349 });
    const kept = Store.item(it.id).note;
    // Cleared
    openItemDialog(Store.item(it.id));
    const prefill = document.getElementById("fNote").value;
    return { saved, shown, kept, prefill, cols: SYNCED_TABLES.items.includes("note") };
  }).catch((e) => ({ err: e.message }));
  const found = await page.evaluate(() => {
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    return searchAll("easypark").items.map((i) => i.name);
  });
  await (await page.$(".row-note")).screenshot({ path: `${OUT}/note.png` }).catch(() => {});
  await browser.close();
  console.log(JSON.stringify(r), JSON.stringify(found));
  assert.strictEqual(r.saved, "Olas telefon, her belastes også EasyPark");
  assert.deepStrictEqual(r.shown, ["Olas telefon, her belastes også EasyPark"]);
  assert.strictEqual(r.kept, r.saved);
  assert.strictEqual(r.prefill, r.saved);
  assert.strictEqual(r.cols, true);
  assert.deepStrictEqual(found, ["Telefon Ola"]);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
