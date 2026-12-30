// SpareBank 1's bare card line («3270 10.12 NOK 181.40 REMA 1000 GRORUD»):
// each shop its own rule, a top-up of our own Revolut is a transfer, the old
// «. nok .» rule goes, and Rydd opp lists what it sent to one item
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
    const mat = Store.saveItem({ name: "Mat", kind: "expense", type: "variable", mode: "spending", amount: 6000, frequency: 1, category: "Mat" });
    const buss = Store.saveItem({ name: "Kollektiv", kind: "expense", type: "variable", mode: "spending", amount: 300, frequency: 1, category: "Transport" });
    Store.saveAccount({ name: "Brukskonto", type: "spending", number: "11112233333" });
    Store.saveAccount({ name: "Revolut NOK", type: "spending", number: "" });
    const bruk = Store.accounts().find((a) => a.name === "Brukskonto");
    // The old rule and what it sent to Mat
    Store.setImportRule(". nok .", mat);
    Store.setImportRule(`. nok .@konto:${bruk.id}`, mat);
    Store.setImportRule("kiwi jeriko jerikoveien", mat);
    const buy = (id, day, amount, store) => Store.saveReceipt(id, [{ id, date: `${now}-${day}`, store, item_id: mat, amount, source: "bank", account_id: bruk.id }], "t");
    buy("bank:a", "10", 181, "3270 10.12 NOK 181.40 REMA 1000 GRORUD 1.0000");
    buy("bank:b", "17", 900, "*3270 17.12 NOK 900.00 Revolut**4789* Kurs: 1.0000");
    buy("bank:c", "19", 46, "*3270 19.12 NOK 46.00 Vipps*Entur App Kurs: 1.0000");
    buy("bank:d", "08", 254, "KIWI JERIKO JERIKOVEIEN OSLO");
    Store.dropImportRules(Store.importRules().map((x) => x.id).filter(isEmptyBankRule));
    const res = { rules: Store.importRules().map((x) => x.id).sort() };
    res.listed = cleanupCardPurchases().map((p) => cardText(p.store)).sort();
    // The feed: the top-up is a transfer, Rema waits for a choice
    const sorted = bankSort(bruk, [
      { id: "x1", date: `${now}-21`, amount: -900, text: "*3270 21.12 NOK 900.00 Revolut**4789* Kurs: 1.0000", booked: true },
      { id: "x2", date: `${now}-21`, amount: -95, text: "*3270 21.12 NOK 95.00 REMA 1000 GRORUD Kurs: 1.0000", booked: true },
    ], `${now}-01`);
    res.feed = [sorted.next.tx.x1?.s, sorted.next.tx.x2?.s];
    // Learning Entur from the card line gives «entur app», not «. nok .»
    learnImportRule({ text: "*3270 19.12 NOK 46.00 Vipps*Entur App Kurs: 1.0000" }, buss, bruk.id, null);
    res.learned = Store.importRules().map((x) => x.id).filter((id) => id.startsWith("entur")).sort();
    // Rydd opp: move Entur, delete the top-up, the rest looks right
    document.querySelector('[data-tab="settings"]')?.click();
    renderCleanup();
    const box = document.getElementById("cleanupBox");
    res.card = box.textContent;
    const entur = [...box.querySelectorAll(".cleanup-row")].find((row) => /Entur/.test(row.textContent));
    const sel = entur.querySelector("select");
    res.options = [...sel.options].map((o) => o.textContent);
    sel.value = buss; sel.dispatchEvent(new Event("change"));
    res.entur = Store.purchases().find((p) => p.id === "bank:c").item_id === buss;
    [...box.querySelectorAll(".cleanup-row")].find((row) => /Revolut/.test(row.textContent)).querySelector(".icon-btn").click();
    res.revolutGone = !Store.purchases().some((p) => p.id === "bank:b");
    [...box.querySelectorAll("button")].find((b) => b.textContent === "Resten ser riktig ut").click();
    res.after = cleanupCardPurchases().length;
    res.cardAfter = document.getElementById("cleanupBox").textContent;
    // Month: clean names
    document.querySelector('[data-tab="month"]')?.click();
    purchasesOpen.add(mat);
    render();
    res.month = [...document.querySelectorAll(".purchase-row .name")].map((n) => n.textContent);
    return res;
  });
  await browser.close();
  assert.deepStrictEqual(r.rules, ["kiwi jeriko jerikoveien"]);
  assert.deepStrictEqual(r.listed, ["REMA 1000 GRORUD", "Revolut**4789*", "Vipps*Entur App"]);
  assert.deepStrictEqual(r.feed, ["t", "?"]);
  assert.ok(r.learned.includes("entur app"), r.learned.join());
  assert.match(r.card, /Kjøp fra kortlinjen \(3\)/);
  assert.deepStrictEqual(r.options, ["Kollektiv", "Mat"]);
  assert.ok(r.entur && r.revolutGone);
  assert.strictEqual(r.after, 0);
  assert.doesNotMatch(r.cardAfter, /Kjøp fra kortlinjen/);
  assert.ok(r.month.includes("REMA 1000 GRORUD"), r.month.join("|"));
  assert.ok(!r.month.some((n) => /NOK/.test(n)), r.month.join("|"));
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
