// «Rydd opp»: bank rules to deleted items, typed-in amounts that override the
// bank, items with no activity and items with nearly the same name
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
    const now = todayYm();
    const old = shiftYm(now, -5);
    const mk = (name, extra = {}) => Store.saveItem({ name, kind: "expense", type: "variable", amount: 100, frequency: 1, due_day: 5, category: "Transport", ...extra });
    const park = mk("Parkering A");
    const gone = mk("Gammel parkering");
    const strom = mk("Strøm");
    const lading = mk("Lading");
    const ellading = mk("El-lading");
    const dead = mk("Avis");
    Store.saveTransaction({ id: "t-old", date: `${old}-03`, item_id: dead, amount: -99, text: "AVIS AS" });
    Store.saveTransaction({ id: "t-strom", date: `${now}-02`, item_id: strom, amount: -800, text: "STRØM AS" });
    for (const id of [park, lading, ellading]) Store.saveTransaction({ id: `t-${id}`, date: `${now}-04`, item_id: id, amount: -10, text: "X" });
    Store.setActual(strom, now, 650);
    Store.setImportRule("onepark", gone);
    Store.setImportRule("onepark@konto:k1", gone);
    Store.setImportRule("strøm as", strom);
    Store.setImportRule("butikk:kiwi", strom);
    Store.setDeleted(gone, true);
    // Items made long ago: not «just edited»
    const later = Date.now() + 40 * 24 * 3600 * 1000;
    const res = {
      rules: cleanupRules().map((x) => [x.text, x.problem, x.ids.length]),
      overrides: cleanupOverrides().map((o) => [o.item.name, o.typed, o.computed]),
      dead: cleanupDead(now, later).map((d) => [d.item.name, d.last]),
      dups: cleanupDuplicates().map(([a, b]) => [a.name, b.name].sort()),
    };
    // Move the broken rule to the new item: both its rules follow
    Store.batch("t", () => { for (const id of cleanupRules()[0].ids) Store.setImportRule(id, park); });
    res.moved = Store.importRules().filter((x) => x.id.startsWith("onepark")).map((x) => Store.item(x.item_id)?.name);
    Store.deleteImportRule("strøm as");
    res.left = Store.importRules().map((x) => x.id).sort();
    Store.setSetting("cleanup_notdup", [pairKey(lading, ellading)]);
    res.dupsAfter = cleanupDuplicates().length;
    document.querySelector('[data-tab="settings"]')?.click();
    renderCleanup();
    res.card = document.getElementById("cleanupBox").textContent;
    return res;
  });
  await browser.close();
  assert.deepStrictEqual(r.rules, [["onepark", "posten finnes ikke lenger", 2], ["strøm as", "", 1]]);
  assert.deepStrictEqual(r.overrides, [["Strøm", 650, 800]]);
  assert.deepStrictEqual(r.dead.map((d) => d[0]), ["Avis"]);
  assert.ok(r.dead[0][1], "Avis was seen before");
  assert.deepStrictEqual(r.dups, [["El-lading", "Lading"]]);
  assert.deepStrictEqual(r.moved, ["Parkering A", "Parkering A"]);
  assert.deepStrictEqual(r.left, ["butikk:kiwi", "onepark", "onepark@konto:k1"]);
  assert.strictEqual(r.dupsAfter, 0);
  assert.match(r.card, /Bankregler/);
  assert.match(r.card, /Beløp du har skrevet inn \(1\)/);
  assert.match(r.card, /Poster uten aktivitet/);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
