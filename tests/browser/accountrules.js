// The same payee from two accounts: each account learns its own item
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
    const cardAcc = Store.saveAccount({ name: "Kortbetaling", type: "bills" });
    const otherAcc = Store.saveAccount({ name: "Annen", type: "spending" });
    const loan = Store.saveItem({ name: "Refinansiering", kind: "expense", type: "fixed", amount: 1600, frequency: 1, due_day: 20, account_id: loanAcc, category: "Lån" });
    const card = Store.saveItem({ name: "Kortnedbetaling", kind: "expense", type: "variable", amount: 500, frequency: 1, account_id: cardAcc, category: "Lån" });
    const tx = { date: "2026-12-13", amount: -500, text: "Kredittbanken - del av Banken" };
    learnImportRule(tx, loan, loanAcc, null);
    learnImportRule(tx, card, cardAcc, null);
    const items = Store.items(); const rules = Store.importRules();
    const name = (id) => Store.item(id)?.name || "";
    return {
      fromLoan: name(bankRuleItem({ ...tx, amount: -1600 }, items, rules, loanAcc)),
      fromCard: name(bankRuleItem(tx, items, rules, cardAcc)),
      // A third account: the general rule's item is paid from another account
      fromOther: name(bankRuleItem(tx, items, rules, otherAcc)),
      noAccount: name(suggestItem(tx, items, rules, "")),
    };
  });
  await browser.close();
  assert.deepStrictEqual(r, { fromLoan: "Refinansiering", fromCard: "Kortnedbetaling", fromOther: "", noAccount: "Kortnedbetaling" });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
