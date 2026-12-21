// Credit cards are their own account type: from the bank, suggested from the
// name, and kept out of «Igjen til neste utbetaling»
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
    Store.saveAccount({ name: "Brukskonto", type: "spending" });
    Store.saveAccount({ name: "SB1 MASTERCARD", type: "spending" });
    const suggested = accountTypeSuggestions().map((s) => [s.a.name, s.type]);
    const fromBank = bankAccountType({ name: "Mastercard", credit: true, balance: -2170 });
    const card = Store.accounts().find((a) => a.name === "SB1 MASTERCARD");
    Store.saveAccount({ ...card, type: "credit" });
    const spending = spendingAccounts().map((a) => a.name);
    document.querySelector('[data-tab="settings"]').click();
    await new Promise((res) => setTimeout(res, 100));
    const heads = [...document.querySelectorAll("#accountList h3.settings-sub")].map((h) => h.textContent);
    const sel = document.querySelector('select[aria-label="Type konto for SB1 MASTERCARD"]').value;
    return { suggested, fromBank, spending, heads, sel };
  });
  await browser.close();
  assert.deepStrictEqual(r.suggested, [["SB1 MASTERCARD", "credit"]]);
  assert.strictEqual(r.fromBank, "credit");
  assert.deepStrictEqual(r.spending, ["Brukskonto"]);
  assert.ok(r.heads.includes("Kredittkort"), JSON.stringify(r.heads));
  assert.strictEqual(r.sel, "credit");
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
