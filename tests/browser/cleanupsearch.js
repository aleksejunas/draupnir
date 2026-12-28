// Typing in the bank rule search keeps the field (vim keys must not take the
// letters), and the list follows what is typed
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  await page.evaluate(() => {
    localStorage.setItem("draupnir-seen-version", "999");
    Vim.setEnabled(true);
    const park = Store.saveItem({ name: "Parkering", kind: "expense", type: "variable", amount: 0, frequency: 1, category: "Transport" });
    const food = Store.saveItem({ name: "Mat", kind: "expense", type: "variable", amount: 0, frequency: 1, category: "Mat" });
    Store.setImportRule("onepark", park);
    Store.setImportRule("kiwi", food);
    document.querySelector('[data-tab="settings"]').click();
    const card = document.getElementById("cleanupBox").closest(".card");
    card.classList.remove("folded");
    renderCleanup();
  });
  await page.focus(".cleanup-filter");
  await page.keyboard.type("onep", { delay: 30 });
  const r = await page.evaluate(() => ({
    focused: document.activeElement?.classList.contains("cleanup-filter"),
    value: document.querySelector(".cleanup-filter").value,
    rules: [...document.querySelectorAll(".cleanup-rule-text")].map((n) => n.textContent),
  }));
  await browser.close();
  assert.deepStrictEqual(r, { focused: true, value: "onep", rules: ["onepark"] });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
