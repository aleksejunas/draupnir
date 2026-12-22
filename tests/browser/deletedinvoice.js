// An invoice on a deleted item doesn't make the document «read before»; one
// on a live item says which item it is on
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
    const data = { sender: "Mobil A", amount: 299, due: "2026-12-15", kid: "123456789", account_number: "12345678903", invoice_no: "A-1", lines: [] };
    const item = Store.saveItem({ name: "Mobil A", kind: "expense", type: "fixed", amount: 299, frequency: 1, due_day: 15, category: "Mobil" });
    const first = planInvoiceImport(data, visibleInvoices(), () => false, "2026-12-20");
    Store.batch("test", () => { for (const row of invoiceRows(first, item)) Store.saveInvoice(row); Store.setSetting(`invoicedoc:${first.fingerprint}`, { at: 1 }); });
    const live = planInvoiceImport(data, visibleInvoices(), (fp) => !!Store.setting(`invoicedoc:${fp}`), "2026-12-20");
    const names = live.lines.flatMap((l) => l.match?.parts || []).map((x) => Store.item(x.item_id)?.name);
    Store.setDeleted(item, true);
    const gone = planInvoiceImport(data, visibleInvoices(), (fp) => !!Store.setting(`invoicedoc:${fp}`), "2026-12-20");
    return { first: first.status, live: live.status, names, gone: gone.status, visible: visibleInvoices().length };
  });
  await browser.close();
  assert.deepStrictEqual(r, { first: "new", live: "duplicate", names: ["Mobil A"], gone: "new", visible: 0 });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
