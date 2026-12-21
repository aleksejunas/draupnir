// Symbol buttons get a tooltip from their aria-label; deleting an account
// says so and can be undone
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
    const staticTitle = document.getElementById("prevMonthBtn").title;
    Store.saveAccount({ name: "Gammel kopi", type: "spending" });
    const btn = el("button", { "aria-label": "Slett", text: "×" });
    const own = el("button", { "aria-label": "A", title: "B", text: "×" });
    // The delete button in Oppsett → Kontoer
    document.querySelector('[data-tab="settings"]')?.click();
    await new Promise((res) => setTimeout(res, 100));
    const x = [...document.querySelectorAll("button.icon-btn")].find((b) => b.title.includes("Gammel kopi"));
    const title = x?.title;
    x?.click();
    const asked = x?.textContent;
    const stillThere = Store.accounts().some((a) => a.name === "Gammel kopi");
    x?.click();
    await new Promise((res) => setTimeout(res, 50));
    const toast = document.getElementById("toastMsg").textContent;
    const undoShown = !document.getElementById("toastUndo").hidden;
    document.getElementById("toastUndo").click();
    const back = Store.accounts().some((a) => a.name === "Gammel kopi");
    return { asked, stillThere, staticTitle, made: btn.title, own: own.title, title, toast, undoShown, back };
  });
  await browser.close();
  assert.strictEqual(r.asked, "Slett kontoen?");
  assert.strictEqual(r.stillThere, true);
  assert.strictEqual(r.staticTitle, "Forrige måned");
  assert.strictEqual(r.made, "Slett");
  assert.strictEqual(r.own, "B");
  assert.strictEqual(r.title, "Slett kontoen Gammel kopi (kan angres)");
  assert.strictEqual(r.toast, "Slettet kontoen «Gammel kopi»");
  assert.ok(r.undoShown && r.back, JSON.stringify(r));
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
