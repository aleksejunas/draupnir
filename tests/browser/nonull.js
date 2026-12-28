// No tab shows the word «null» or «undefined» where something was left out
// (replaceChildren and append write null as text)
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const OUT = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium", args: ["--no-sandbox"], userDataDir: `${OUT}/profile` });
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.DRAUPNIR_URL || "http://localhost:8766/", { waitUntil: "networkidle0" });
  const found = await page.evaluate(async () => {
    localStorage.setItem("draupnir-seen-version", "999");
    const out = [];
    for (const tab of [...document.querySelectorAll("[data-tab]")].map((b) => b.dataset.tab)) {
      document.querySelector(`[data-tab="${tab}"]`).click();
      document.querySelectorAll(".card.settings.folded").forEach((c) => c.classList.remove("folded"));
      render();
      await new Promise((r) => setTimeout(r, 300));
      const walker = document.createTreeWalker(document.querySelector(`#view-${tab}`) || document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (/^\s*(null|undefined)\s*$/.test(n.textContent)) out.push(`${tab}: <${n.parentElement.id || n.parentElement.className || n.parentElement.tagName}>`);
      }
    }
    return out;
  });
  await browser.close();
  assert.deepStrictEqual(found, []);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
