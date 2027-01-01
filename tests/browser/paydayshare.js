// Payday checklist: each payout gets its share of the month's transfers
// (AAP every other week: about half), and «Overfør» can be turned off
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
    const today = isoDate(new Date());
    Store.saveAccount({ name: "Brukskonto", type: "spending", number: "11112233333" });
    Store.saveAccount({ name: "BIL", type: "bills", number: "11112244444" });
    const bruk = Store.accounts().find((a) => a.name === "Brukskonto");
    const bil = Store.accounts().find((a) => a.name === "BIL");
    Store.saveItem({ name: "Forsikring bil", kind: "expense", type: "fixed", amount: 1200, frequency: 1, due_day: 20, category: "Transport", account_id: bil.id });
    const aap = Store.saveItem({ name: "AAP", kind: "income", type: "fixed", amount: 9000, interval_days: 14, anchor_date: today, category: "Inntekt", account_id: bruk.id });
    const ym = today.slice(0, 7);
    const n = paymentDays(Store.item(aap), ym).length;
    render();
    const box = document.getElementById("paydayChecklist");
    const res = { n, text: box.textContent, amounts: [...box.querySelectorAll(".payday-list-row .amt")].map((x) => x.textContent) };
    // A monthly salary alone gets all of it
    Store.saveItem({ ...Store.item(aap), interval_days: null, anchor_date: null, due_day: Number(today.slice(8)) });
    render();
    res.alone = [...box.querySelectorAll(".payday-list-row .amt")].map((x) => x.textContent);
    res.aloneText = box.textContent;
    // Turned off: nothing can be sent
    Store.setSetting("features", { ...(Store.setting("features") || {}), transfers: false });
    res.off = featureOn("transfers");
    try { await sb1Transfer({ amount: "1.00", fromAccount: "1", toAccount: "2", currencyCode: "NOK" }); res.sent = true; } catch (e) { res.err = e.message; }
    renderFeatureSettings();
    res.settings = document.getElementById("featureList").textContent;
    return res;
  });
  await browser.close();
  const norm = (s) => s.replace(/\s/g, " ");
  const share = 1 / r.n;
  assert.deepStrictEqual(r.amounts.map(norm), [`${Math.round(1200 * share).toLocaleString("nb-NO").replace(/\s/g, " ")} kr`]);
  if (r.n > 1) assert.match(norm(r.text), /av månedens 1 200 kr/);
  assert.deepStrictEqual(r.alone.map(norm), ["1 200 kr"]);
  assert.doesNotMatch(r.aloneText, /av månedens/);
  assert.strictEqual(r.off, false);
  assert.ok(!r.sent && /slått av/.test(r.err), r.err);
  assert.match(r.settings, /Overfør fra sjekklisten/);
  assert.deepStrictEqual(errors, []);
  console.log("OK", r.n);
})().catch((e) => { console.error(e); process.exit(1); });
