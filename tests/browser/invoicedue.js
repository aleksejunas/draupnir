// Parts of one invoice are drawn on the invoice's due date, whatever due day
// each item had before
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
    const today = isoDate(new Date());
    const ym = today.slice(0, 7);
    const day = Number(today.slice(8));
    const other = day === 1 ? 2 : 1;
    const a = Store.saveItem({ name: "Del A", kind: "expense", type: "fixed", amount: 800, frequency: 1, due_day: day, category: "Forsikring" });
    const b = Store.saveItem({ name: "Del B", kind: "expense", type: "fixed", amount: 200, frequency: 1, due_day: other, category: "Forsikring" });
    Store.saveInvoice({ id: "i1", creditor: "Forsikring AS", item_id: a, ym, amount: 800, due: today, doc: "d1" });
    Store.saveInvoice({ id: "i2", creditor: "Forsikring AS", item_id: b, ym, amount: 200, due: today, doc: "d1" });
    // An AvtaleGiro overview: no due date; one item has the day, one has none
    const c = Store.saveItem({ name: "Del C", kind: "expense", type: "fixed", amount: 300, frequency: 1, due_day: day, category: "Forsikring" });
    const d = Store.saveItem({ name: "Del D", kind: "expense", type: "fixed", amount: 100, frequency: 1, category: "Forsikring" });
    Store.saveInvoice({ id: "i3", creditor: "Forsikring AS", item_id: c, ym, amount: 300, doc: "d2", autopay: true });
    Store.saveInvoice({ id: "i4", creditor: "Forsikring AS", item_id: d, ym, amount: 100, doc: "d2", autopay: true });
    const acts = Store.actualsFor(ym);
    return { d: occurrencesInMonth(Store.item(d), ym, acts)[0]?.day, a: occurrencesInMonth(Store.item(a), ym, acts)[0]?.day, b: occurrencesInMonth(Store.item(b), ym, acts)[0]?.day, day,
      line: reminders().find((x) => /trekkes i dag/.test(x.text))?.amount || "" };
  });
  await browser.close();
  assert.strictEqual(r.a, r.day);
  assert.strictEqual(r.b, r.day);
  assert.strictEqual(r.d, r.day);
  assert.match(r.line, /1\s400/);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
