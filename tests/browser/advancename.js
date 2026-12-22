// The advance card's name can be changed by tapping it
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
    Store.saveAdvance({ date: isoDate(new Date()), name: "Privat", amount: 350 });
    render();
    const input = document.querySelector("#advanceCards .advance-name");
    const before = input?.value;
    input.value = "Ola";
    input.dispatchEvent(new Event("change"));
    await new Promise((res) => setTimeout(res, 50));
    return { before, stored: Store.advances()[0].name, heading: document.querySelector("#advanceCards h2")?.textContent,
      value: document.querySelector("#advanceCards .advance-name")?.value };
  });
  await browser.close();
  assert.strictEqual(r.before, "Privat");
  assert.strictEqual(r.stored, "Ola");
  assert.strictEqual(r.value, "Ola");
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
