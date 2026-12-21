// A bill read as a receipt: «Legg inn som faktura» hands it to the invoice reader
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
    Store.saveItem({ kind: "expense", name: "Mat", category: "Mat", type: "variable", frequency: 1, amount: 8000, mode: "spending" });
    receiptApiKey = () => "test";
    const read = (kind) => async () => ({ is_receipt: true, kind, store: "Bilabonnement AS", date: isoDate(new Date()), charge_date: "",
      currency: "NOK", total: 1200, card: "", lines: [{ text: "Abonnement", amount: 1200, item: "", tag: "", new_item: { name: "Bil", category: "Bil" } }] });
    const pdf = () => new File([new Uint8Array([37, 80, 68, 70])], "faktura.pdf", { type: "application/pdf" });
    const out = {};
    readReceipt = read("handel");
    await startReceipt(pdf());
    out.shop = !!document.querySelector(".purchase-invoice");
    purchaseDialog.close();
    await new Promise((r) => setTimeout(r, 50));
    readReceipt = read("regning");
    window.__sent = null;
    startInvoice = (f) => { window.__sent = f.name; };
    await startReceipt(pdf());
    out.bill = !!document.querySelector(".purchase-invoice");
    document.querySelector(".purchase-invoice button").click();
    out.sent = window.__sent;
    out.closed = !purchaseDialog.open;
    out.purchases = Store.purchases({ after: "2000-01-01" }).length;
    return out;
  });
  await browser.close();
  assert.deepStrictEqual(r, { shop: false, bill: true, sent: "faktura.pdf", closed: true, purchases: 0 });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
