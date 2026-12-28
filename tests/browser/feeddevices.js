// The accounts a person chose on one device are fetched by their other devices
// too, when those are logged in to the bank; another person's are not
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
    const mine = Store.saveAccount({ name: "Brukskonto", type: "spending", sort: 0 });
    const theirs = Store.saveAccount({ name: "Deres konto", type: "spending", sort: 1 });
    Store.setSetting(`bankfeed:${mine}`, { provider: "sb1", ext: "e1", number: "1", person: me || null, device: "the-other-phone" });
    Store.setSetting(`bankfeed:${theirs}`, { provider: "sb1", ext: "e2", number: "2", person: "someone-else", device: "their-phone" });
    const names = () => myFeeds("sb1").map((f) => f.account.name);
    const out = { off: names() };
    noteBankConnected("sb1", true);
    out.on = names();
    out.eb = myFeeds("eb").length;
    noteBankConnected("sb1", false);
    out.offAgain = names();
    return out;
  });
  await browser.close();
  assert.deepStrictEqual(r, { off: [], on: ["Brukskonto"], eb: 0, offAgain: [] });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
