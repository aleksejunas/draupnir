// A bill's PDF lands on the date the money is drawn, and new purchases default
// to the main spending account (the first added, not the first by name)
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
    localStorage.removeItem("draupnir-pay-with");
    Store.saveAccount({ name: "Hovedkonto", type: "spending", sort: 0 });
    Store.saveAccount({ name: "Fagforening", type: "spending", sort: 1 });
    Store.saveItem({ kind: "expense", name: "Bil – forbruk", category: "Bil", type: "variable", frequency: 1, amount: 1500, mode: "spending" });
    Store.saveItem({ kind: "expense", name: "Husleie", category: "Bolig", type: "fixed", frequency: 1, amount: 5000, mode: "bill" });
    const today = isoDate(new Date());
    const out = {
      future: chargeDate(addDays(today, 10)) === addDays(today, 10), far: chargeDate(addDays(today, 90)), bad: chargeDate("23.11.2026"),
      rentOn: Store.accounts().find((a) => a.id === accountOf(Store.items().find((i) => i.name === "Husleie")))?.name,
    };
    // Reading a PDF invoice: dated 20 days back, drawn 3 days back
    receiptApiKey = () => "test";
    readReceipt = async () => ({ is_receipt: true, kind: "regning", store: "Bilabonnement AS", date: addDays(today, -20), charge_date: addDays(today, -3),
      currency: "NOK", total: 1200, card: "", lines: [{ text: "Abonnement", amount: 1200, item: "", tag: "", new_item: { name: "Bil – forbruk", category: "Bil" } }] });
    await startReceipt(new File([new Uint8Array([37, 80, 68, 70])], "faktura.pdf", { type: "application/pdf" }));
    out.date = purchase.date === addDays(today, -3);
    out.payWith = Store.accounts().find((a) => `acc:${a.id}` === document.getElementById("pAccount").value)?.name;
    return out;
  });
  await browser.close();
  assert.deepStrictEqual(r, { future: true, far: null, bad: null, rentOn: "Hovedkonto", date: true, payWith: "Hovedkonto" });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
