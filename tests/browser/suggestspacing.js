// Suggested new items on a receipt: each its own block with the goods it is for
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
    Store.saveItem({ name: "Mat", kind: "expense", type: "variable", amount: 4000, frequency: 1, category: "Mat", mode: "spending" });
    openPurchaseDialog(null, { purchase: { parts: [
      { item_id: "", amount: 215, lines: [{ text: "BOKSÅPNER", amount: 99 }, { text: "LYSRØR", amount: 116 }], suggest: { name: "Husholdning", category: "Husholdning" } },
      { item_id: "", amount: 25, lines: [{ text: "HUNDEPOSER", amount: 25 }], suggest: { name: "Hund", category: "Kjæledyr" } },
    ] } });
    const choices = [...document.querySelectorAll("#pParts .suggest-choice")];
    const rects = choices.map((c) => c.getBoundingClientRect());
    return { count: choices.length, texts: choices.map((c) => c.textContent), gap: rects.length > 1 ? rects[1].top - rects[0].bottom : 0 };
  });
  await browser.close();
  assert.strictEqual(r.count, 2, JSON.stringify(r));
  assert.match(r.texts[0], /Husholdning.*for BOKSÅPNER, LYSRØR/);
  assert.match(r.texts[1], /Hund.*for HUNDEPOSER/);
  assert.ok(r.gap >= 10, `gap ${r.gap}`);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
