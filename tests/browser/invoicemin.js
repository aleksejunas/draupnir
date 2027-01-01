// A credit card bill with a minimum: pay all of it or the minimum; the
// choice becomes the invoice's amount and the new bill's
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  await page.setViewport({ width: 700, height: 1100 });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  const r = await page.evaluate(() => {
    localStorage.setItem("draupnir-seen-version", "999");
    Store.saveAccount({ name: "Brukskonto", type: "spending", sort: 0 });
    const due = addDays(isoDate(new Date()), 9);
    const data = { sender: "Kortbanken", name: "Kredittkort", category: "Lån og kreditt", amount: 3065, min_amount: 450, due,
      kid: "12345678903", account_number: "", autopay: false, doc_type: "invoice",
      line_items: [{ invoice_no: "", period_start: "", period_end: "", due, amount: 3065 }], parts: [] };
    invoiceDialog().showModal();
    renderInvoice(data);
    const body = document.getElementById("invoiceBody");
    const out = { summary: body.querySelector(".invoice-summary").textContent, options: [...body.querySelectorAll(".invoice-pay-option")].map((o) => o.textContent) };
    const name = document.getElementById("invoiceNewName");
    name.value = "Kredittkort: Kortbanken"; name.dispatchEvent(new Event("input"));
    body.querySelector('input[value="min"]').checked = true;
    body.querySelector('input[value="min"]').dispatchEvent(new Event("change"));
    out.field = body.querySelector(".invoice-line-edit input[aria-label='Beløp']").value;
    out.warn = body.querySelector(".invoice-warn").hidden;
    out.hint = body.querySelector(".invoice-effect").textContent;
    return out;
  });
  await page.screenshot({ path: `${OUT}/invoicemin.png` });
  const saved = await page.evaluate(() => {
    document.getElementById("invoiceSaveBtn").click();
    const it = Store.items().find((x) => x.name === "Kredittkort: Kortbanken");
    return { amount: it?.amount, invoices: Store.invoices().map((x) => x.amount) };
  });
  // Without a minimum: no choice
  const none = await page.evaluate(() => {
    invoiceDialog().showModal();
    renderInvoice({ sender: "Strøm AS", name: "Strøm", category: "Bolig", amount: 900, min_amount: 0, due: addDays(isoDate(new Date()), 3),
      kid: "55555", account_number: "", autopay: false, doc_type: "invoice", line_items: [], parts: [] });
    return document.querySelectorAll(".invoice-pay").length;
  });
  await browser.close();
  const norm = (s) => s.replace(/\s/g, " ");
  assert.match(norm(r.summary), /Minstebeløp450 kr/);
  assert.deepStrictEqual(r.options.map(norm), ["Hele beløpet, 3 065 kr", "Minstebeløpet, 450 kr"]);
  assert.strictEqual(r.field, "450");
  assert.strictEqual(r.warn, true);
  assert.match(norm(r.hint), /Lager en ny regning, Kredittkort: Kortbanken, på 450 kr/);
  assert.strictEqual(saved.amount, 450);
  assert.deepStrictEqual(saved.invoices, [450]);
  assert.strictEqual(none, 0);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
