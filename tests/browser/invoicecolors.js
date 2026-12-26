// Each invoice row in the item dialog carries its status as a class, so paid,
// unpaid and overdue rows look different, and so do their buttons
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
    const id = Store.saveItem({ name: "Forening", kind: "expense", type: "fixed", amount: 100, frequency: 1, due_day: 20, category: "Medlemskap" });
    const today = isoToday();
    const ym = today.slice(0, 7);
    const later = `${Number(today.slice(0, 4)) + 1}-01-20`;
    Store.batch("test", () => {
      Store.saveInvoice({ id: "i1", item_id: id, creditor: "1", invoice_no: "1", ym, due: "2020-01-20", amount: 100 });
      Store.saveInvoice({ id: "i2", item_id: id, creditor: "1", invoice_no: "2", ym, due: "2020-02-20", amount: 100 });
      Store.saveInvoice({ id: "i3", item_id: id, creditor: "1", invoice_no: "3", ym, due: later, amount: 100 });
      Store.saveAllocation({ tx_id: `manual:${today}`, tx_date: today, invoice_id: "i1", amount: 100 });
    });
    openItemDialog(Store.item(id));
    return [...document.querySelectorAll("#invoiceSectionList .invoice-item-row")].map((row) => ({
      look: [...row.classList].find((c) => c.startsWith("is-")),
      stripe: getComputedStyle(row).borderLeftColor,
      button: getComputedStyle(row.querySelector(".invoice-item-actions .btn-ghost")).color,
      text: row.querySelector("[class^=invoice-paid], .invoice-unpaid, .invoice-overdue, .invoice-partial")?.textContent,
    }));
  });
  await browser.close();
  const looks = r.map((x) => x.look).sort();
  assert.deepStrictEqual(looks, ["is-overdue", "is-paid", "is-unpaid"]);
  assert.strictEqual(new Set(r.map((x) => x.stripe)).size, 3, JSON.stringify(r));
  assert.ok(r.find((x) => x.look === "is-paid").text.includes("Betalt"));
  // «Ikke betalt» on the paid one looks different from «Merk betalt» on the others
  const paidBtn = r.find((x) => x.look === "is-paid").button;
  assert.ok(r.filter((x) => x.look !== "is-paid").every((x) => x.button !== paidBtn), JSON.stringify(r));
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
