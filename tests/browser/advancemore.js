// A second transfer to someone with an open advance card goes on that card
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
    const acc = Store.saveAccount({ name: "Bruk", type: "spending" });
    const today = isoDate(new Date());
    const first = { date: addDays(today, -2), amount: -300, text: "Ola Nordmann" };
    const id = linkAdvanceTx("new", first, "tx-1", acc, "Ola");
    const second = { date: today, amount: -50, text: "Ola Nordmann" };
    openImportTxs([second], acc);
    const row = importRows[0];
    document.getElementById("importDialog").close();
    // An old, settled card is no reason: a new card then
    return { itemId: row.itemId, expected: `adv:${id}` };
  });
  await browser.close();
  assert.strictEqual(r.itemId, r.expected);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
