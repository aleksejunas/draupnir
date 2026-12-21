// The bank review: a one-off amount far from the budget is not ticked as a new
// price, and moving an item Claude guessed is not ticked either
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
    const loanAcc = Store.saveAccount({ name: "Lån", type: "bills" });
    const cardAcc = Store.saveAccount({ name: "Kort", type: "bills" });
    const loan = Store.saveItem({ name: "Lån", kind: "expense", type: "fixed", amount: 1600, frequency: 1, due_day: 20, account_id: loanAcc, category: "Lån" });
    const phone = Store.saveItem({ name: "Mobil", kind: "expense", type: "fixed", amount: 400, frequency: 1, due_day: 5, category: "Mobil" });
    const ym = todayYm();
    importAccount = { number: "", id: cardAcc, balance: "" };
    importRows = [
      { tx: { date: `${ym}-13`, amount: -500, text: "Banken" }, itemId: loan, ai: true },
      { tx: { date: `${ym}-05`, amount: -450, text: "Mobil" }, itemId: phone, ai: false },
    ];
    const prices = importPriceSuggestions().map((p) => [Store.item(p.item.id).name, p.sure]);
    importMoves.clear(); importPriceTicks.clear();
    renderBankImport();
    return { prices, moveLoan: importMoves.get(loan), tickLoan: importPriceTicks.get(loan), tickPhone: importPriceTicks.get(phone) };
  });
  await browser.close();
  assert.deepStrictEqual(r.prices.sort(), [["Lån", false], ["Mobil", true]]);
  assert.strictEqual(r.moveLoan, false);
  assert.strictEqual(r.tickLoan, false);
  assert.strictEqual(r.tickPhone, true);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
