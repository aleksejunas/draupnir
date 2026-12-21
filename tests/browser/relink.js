// Connecting to the bank again finds the accounts linked last time, also
// those without a Norwegian number (Revolut gives new ids each time)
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
    const before = Store.accounts().length;
    const first = [{ ext: "uid-1", number: "LT001234", name: "Revolut NOK" }, { ext: "card-1", number: "", name: "Mastercard" }];
    linkBankAccounts("eb", first, new Map([["uid-1", "new"], ["card-1", "new"]]));
    const afterFirst = Store.accounts().length;
    // A new connection: new id for the Revolut account, same IBAN; same card id
    const second = [{ ext: "uid-2", number: "LT001234", name: "Revolut NOK" }, { ext: "card-1", number: "", name: "Mastercard" }];
    const preset = new Map(second.map((b) => [b.ext, linkedAccountFor("eb", b)?.id || ""]));
    linkBankAccounts("eb", second, preset);
    // Without choices too (automatic relinking)
    linkBankAccounts("eb", second);
    const rev = Store.accounts().find((a) => a.name === "Revolut NOK");
    return { added: afterFirst - before, total: Store.accounts().length - before, presetBoth: [...preset.values()].every(Boolean), ext: bankFeed(rev.id).ext };
  });
  await browser.close();
  assert.deepStrictEqual(r, { added: 2, total: 2, presetBoth: true, ext: "uid-2" });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
