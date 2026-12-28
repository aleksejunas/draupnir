// «Få tallene på plass»: an unsure item at 0 kr starts from what its invoice
// says, and says where the number comes from
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  const r = await page.evaluate(() => {
    localStorage.setItem("draupnir-seen-version", "999");
    const ym = shiftYm(todayYm(), -1);
    const park = Store.saveItem({ name: "Parkering A", kind: "expense", type: "variable", amount: 0, frequency: 1, due_day: 15, category: "Transport", unsure: 1 });
    const none = Store.saveItem({ name: "Lading A", kind: "expense", type: "variable", amount: 0, frequency: 1, category: "Transport", unsure: 1 });
    Store.saveInvoice({ id: "p1", item_id: park, creditor: "mobil", ym, amount: 166, due: `${ym}-15`, doc: "d1" });
    const a = observedAmount(Store.item(park));
    const b = observedAmount(Store.item(none));
    const row = unsureRow(Store.item(park));
    return { a, b, value: row.querySelector("input").value, meta: row.querySelector(".row-meta").textContent };
  });
  await browser.close();
  assert.strictEqual(r.a.amount, 166);
  assert.match(r.a.from, /^fra fakturaen for /);
  assert.strictEqual(r.b, null);
  assert.strictEqual(r.value, "166");
  assert.match(r.meta, /166 kr fra fakturaen/);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
