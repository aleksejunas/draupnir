// Bank accounts named after their owner get the bank's kind instead
// («BSU ··4521»); names chosen by hand stay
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
    Store.savePerson({ name: "Ola" });
    Store.savePerson({ name: "Kari" });
    const owner = "Ola Nordmann";
    const names = {
      bsu: bankAccountName(owner, owner, "BSU", "12345674521"),
      nick: bankAccountName("BUFFER", owner, "SAVINGS", "12345670001"),
      felles: bankAccountName("Kari & Ola Felles", "", "CURRENT", "12345670002"),
      caps: bankAccountName("OLA", "", "CURRENT", "12345670003"),
      noOwner: bankAccountName("Ola Nordmann", "", "STANDARD_ACCOUNT", "12345677712"),
      unknown: bankAccountName("", owner, "", "12345670099"),
    };
    const types = {
      bsu: bankAccountType({ name: "BSU ··4521", balance: 0 }),
      unknownEmpty: bankAccountType({ name: "Konto ··0099", balance: 0 }),
      unknownMoney: bankAccountType({ name: "Konto ··0099", balance: 500 }),
      tax: bankAccountType({ name: "Skattetrekkskonto ··1", balance: 0 }),
      current: bankAccountType({ name: "Brukskonto ··7712", balance: 0 }),
    };
    // Existing accounts from before: renamed on the next fetch, unless named by hand
    Store.saveAccount({ name: owner, type: "spending", number: "12345674521" });
    Store.saveAccount({ name: "Kari & Ola Felles", type: "spending", number: "12345670002" });
    const acc = (n) => Store.accounts().find((a) => a.number === n);
    const feeds = [acc("12345674521"), acc("12345670002")].map((account) => ({ account, feed: { ext: account.number, number: account.number } }));
    const list = [
      { ext: "12345674521", number: "12345674521", owner, name: bankAccountName(owner, owner, "BSU", "12345674521"), balance: 0 },
      { ext: "12345670002", number: "12345670002", owner: "", name: "Kari & Ola Felles", balance: 10 },
    ];
    const renamed = renameOwnerNamedAccounts(feeds, list);
    const all = [{ name: owner, currency: "NOK", iban: "LT001" }, { name: owner, currency: "EUR", iban: "LT002" }, { name: owner, currency: "EUR", iban: "LT003" }];
    const revolut = [ebAccountName(all[0], "NOK", all), ebAccountName(all[1], "EUR", all), ebAccountName({ name: "Regninger", currency: "NOK" }, "NOK", all)];
    return { names, types, renamed, revolut, after: [acc("12345674521").name, acc("12345674521").type, acc("12345670002").name, acc("12345670002").type] };
  });
  await browser.close();
  assert.deepStrictEqual(r.names, { bsu: "BSU ··4521", nick: "BUFFER", felles: "Kari & Ola Felles", caps: "OLA", noOwner: "Brukskonto ··7712", unknown: "Konto ··0099" });
  assert.deepStrictEqual(r.types, { bsu: "savings", unknownEmpty: "savings", unknownMoney: "spending", tax: "savings", current: "spending" });
  assert.strictEqual(r.renamed, 1);
  assert.deepStrictEqual(r.revolut, ["Revolut NOK", "Revolut EUR ··T002", "Regninger"]);
  assert.deepStrictEqual(r.after, ["BSU ··4521", "savings", "Kari & Ola Felles", "spending"]);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
