// «Slå sammen»: purchases, transactions, invoices, rules and typed-in amounts
// move to the item kept, the other goes, and it can be undone. Bankkobling
// says why nothing is fetched when the accounts were chosen as someone else.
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
    const mk = (name, extra = {}) => Store.saveItem({ name, kind: "expense", type: "variable", mode: "spending", amount: 300, frequency: 1, category: "Helse", ...extra });
    const keep = mk("Apotek");
    const gone = mk("Apotek Sentrum 12");
    const bill = Store.saveItem({ name: "Strøm", kind: "expense", type: "variable", amount: 900, frequency: 1, due_day: 5, category: "Bolig" });
    const buy = (id, itemId, amount) => Store.saveReceipt(id, [{ id, date: `${now}-03`, store: "APOTEKET", item_id: itemId, amount, source: "bank" }], "t");
    buy("bank:1", keep, 100); buy("bank:2", gone, 50); buy("bank:3", gone, 25);
    Store.saveTransaction({ id: "tx1", date: `${now}-04`, item_id: gone, amount: -10, text: "X" });
    Store.setImportRule("apotek sentrum", gone);
    Store.setActual(gone, shiftYm(now, -1), 70);
    Store.setActual(keep, shiftYm(now, -1), 30);
    const res = {};
    // The dialog from Rydd opp: keep «Apotek»
    openMergeDialog(Store.item(keep), Store.item(gone));
    const d = document.getElementById("mergeDialog");
    res.text = d.textContent;
    d.querySelector(".btn-primary").click();
    res.open = d.open;
    res.goneDeleted = !Store.item(gone) || !!Store.item(gone).deleted;
    res.purchases = Store.purchases({ itemId: keep }).map((p) => p.amount).sort((a, b) => a - b);
    res.tx = Store.transactions?.({}).find?.((t) => t.id === "tx1")?.item_id === keep;
    res.rule = Store.importRules().find((x) => x.id === "apotek sentrum")?.item_id === keep;
    res.actual = Store.actualsFor(shiftYm(now, -1)).get(keep);
    // Undo brings it all back
    undoSteps(1);
    res.undone = [!!Store.item(gone) && !Store.item(gone).deleted, Store.purchases({ itemId: gone }).length, Store.importRules().find((x) => x.id === "apotek sentrum")?.item_id === gone];
    // A bill can't take an income, and kinds must match
    const inc = Store.saveItem({ name: "Lønn", kind: "income", type: "fixed", amount: 1000, frequency: 1, due_day: 20, category: "Inntekt" });
    res.block = mergeBlock(Store.item(inc), Store.item(bill));
    // The menu has it
    render();
    // Bankkobling: chosen as someone else
    const pid = Store.savePerson({ name: "Kari", sort: 0 }) || Store.people()[0]?.id;
    Store.saveAccount({ name: "Brukskonto", type: "spending", number: "11112233333" });
    const a = Store.accounts().find((x) => x.name === "Brukskonto");
    Store.setSetting(`bankfeed:${a.id}`, { provider: "sb1", ext: "e1", number: "11112233333", person: Store.people()[0].id, device: "other" });
    res.bank = bankNoFeedsText("sb1");
    Store.setSetting(`bankfeed:${a.id}`, { provider: "sb1", ext: "e1", number: "11112233333", person: me || null, device: "other" });
    localStorage.removeItem("draupnir-bank-connected:sb1");
    res.bankDevice = bankNoFeedsText("sb1");
    return res;
  });
  await browser.close();
  assert.match(r.text, /Slå sammen to poster/);
  assert.match(r.text, /2 kjøp/);
  assert.strictEqual(r.open, false);
  assert.ok(r.goneDeleted);
  assert.deepStrictEqual(r.purchases, [25, 50, 100]);
  assert.ok(r.rule);
  assert.strictEqual(r.actual, 100);
  assert.match(r.block, /inntekt og en utgift/);
  assert.deepStrictEqual(r.undone, [true, 2, true]);
  assert.match(r.bank, /valgt av «Kari»/);
  assert.match(r.bankDevice, /valgt på en annen enhet/);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
