// Måned: categories fold like in Poster, kept apart from Poster's, with
// «Skjul alle» / «Vis alle»
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  await page.setViewport({ width: 420, height: 900 });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  const r = await page.evaluate(() => {
    localStorage.setItem("draupnir-seen-version", "999");
    const mk = (name, category, amount) => Store.saveItem({ name, kind: "expense", type: "fixed", amount, frequency: 1, due_day: 5, category });
    mk("Strøm", "Bolig", 1200); mk("Husleie", "Bolig", 9000); mk("Netflix", "Abonnement", 129);
    document.querySelector('[data-tab="month"]').click();
    const box = document.getElementById("monthList");
    const heads = () => [...box.querySelectorAll(".group-toggle")].map((b) => [b.querySelector("h3").textContent, b.getAttribute("aria-expanded"), b.querySelector(".group-sum").textContent]);
    const rows = () => box.querySelectorAll(".month-row").length;
    const res = { before: rows() };
    [...box.querySelectorAll(".group-toggle")].find((b) => /Bolig/.test(b.textContent)).click();
    res.folded = heads(); res.foldedRows = rows();
    // Poster is not folded by it
    document.querySelector('[data-tab="items"]').click();
    res.itemsCollapsed = document.querySelectorAll("#itemList .group-card.collapsed, .view:not([hidden]) .group-card.collapsed").length;
    document.querySelector('[data-tab="month"]').click();
    const all = () => [...box.querySelectorAll(".month-tools button")][0];
    res.btn = all().textContent;
    all().click();
    res.allRows = rows(); res.btnAfter = all().textContent;
    return res;
  });
  await page.screenshot({ path: `${OUT}/monthfold.png` });
  await page.evaluate(() => document.querySelector(".month-tools button").click());
  const back = await page.evaluate(() => document.querySelectorAll("#monthList .month-row").length);
  await browser.close();
  assert.strictEqual(r.before, 3);
  const bolig = r.folded.find((h) => h[0] === "Bolig");
  assert.strictEqual(bolig[1], "false");
  assert.strictEqual(bolig[2].replace(/\s/g, " "), "2 poster · 10 200 kr / 10 200 kr");
  assert.strictEqual(r.foldedRows, 1);
  assert.strictEqual(r.itemsCollapsed, 0);
  assert.strictEqual(r.btn, "Skjul alle");
  assert.strictEqual(r.allRows, 0);
  assert.strictEqual(r.btnAfter, "Vis alle");
  assert.strictEqual(back, 3);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
