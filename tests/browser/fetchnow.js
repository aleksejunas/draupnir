// «↻ hentet …» on Oversikt fetches from the bank without going to Oppsett
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewport({ width: 412, height: 900 });
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  const before = await page.evaluate(() => {
    localStorage.setItem("draupnir-seen-version", "999");
    Store.saveAccount({ name: "Brukskonto", type: "spending" });
    const none = !!document.querySelector(".bank-fetch-now");
    const a = Store.accounts()[0];
    Store.setSetting("features", { bankfeed: true });
    Store.setSetting(`bankfeed:${a.id}`, { provider: "sb1", ext: "x", number: "", person: me || null, device: bankDeviceId() });
    window.__calls = 0;
    bankRefresh = async ({ force }) => { window.__calls += force ? 1 : 0; localStorage.setItem("draupnir-bank-fetched", String(Date.now())); return { balances: 2, pending: 3, auto: 0, error: null }; };
    localStorage.removeItem("draupnir-bank-fetched");
    setTab("overview"); render();
    return { none, text: document.querySelector(".bank-fetch-now")?.textContent };
  });
  await page.click(".bank-fetch-now");
  await new Promise((r) => setTimeout(r, 300));
  const after = await page.evaluate(() => ({ calls: window.__calls, toast: document.getElementById("toastMsg").textContent,
    text: document.querySelector(".bank-fetch-now").textContent, disabled: document.querySelector(".bank-fetch-now").disabled }));
  await browser.close();
  assert.deepStrictEqual(before, { none: false, text: "↻ ikke hentet ennå" });
  assert.strictEqual(after.calls, 1);
  assert.strictEqual(after.toast, "Hentet saldo for 2 kontoer · 3 til godkjenning");
  assert.match(after.text, /^↻ hentet \d\d:\d\d$/);
  assert.strictEqual(after.disabled, false);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
