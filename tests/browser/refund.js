// Money back on a bill: chosen in the bank review, learned for next time, and
// taken off the month's invoice amount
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
    Store.saveAccount({ name: "Brukskonto", type: "spending" });
    Store.saveAccount({ name: "STRØM", type: "bills" });
    const acc = Store.accounts().find((a) => a.name === "STRØM").id;
    Store.saveItem({ kind: "expense", name: "Strøm", category: "Bolig", type: "variable", mode: "bill", frequency: 1, amount: 1500, account_id: acc });
    Store.saveItem({ kind: "expense", name: "Mat", category: "Mat", type: "variable", mode: "spending", frequency: 1, amount: 8000 });
    Store.saveItem({ kind: "income", name: "Lønn", category: "Arbeid", type: "fixed", frequency: 1, amount: 20000 });
    const strom = Store.items().find((i) => i.name === "Strøm").id;
    const ym = todayYm();
    const day = `${ym}-05`;
    Store.saveInvoice({ id: "strom:1", item_id: strom, ym, amount: 3000, due: `${ym}-03`, creditor: "x", kid: null });
    openImportTxs([{ date: day, amount: 1800, text: "Nettselskapet Norgespris" }], acc);
    const sel = [...document.querySelectorAll("#importList select")].find((s) => s.getAttribute("aria-label")?.startsWith("Post for"));
    if (!sel) return { selects: [...document.querySelectorAll("#importList select")].map((s) => s.getAttribute("aria-label")), html: document.getElementById("importList").innerText.slice(0, 400) };
    const groups = [...sel.querySelectorAll("optgroup")].map((g) => g.label);
    const back = [...sel.querySelectorAll('optgroup[label="Tilbake på en regning"] option')].map((o) => o.textContent);
    sel.value = strom; sel.dispatchEvent(new Event("change"));
    document.getElementById("importApplyBtn").click();
    await new Promise((res) => setTimeout(res, 100));
    const acts = Store.actualsFor(ym);
    return { groups, back, amount: acts.get(strom),
      rule: bankRuleItem({ amount: 2300, text: "Nettselskapet Norgespris" }, Store.items(), Store.importRules()) === strom,
      wrongWay: bankRuleItem({ amount: -50, text: "Nettselskapet Norgespris" }, Store.items(), Store.importRules()) };
  });
  await browser.close();
  assert.ok(r.groups.includes("Tilbake på en regning"), JSON.stringify(r.groups));
  assert.deepStrictEqual(r.back, ["Tilbake: Strøm"]);
  assert.strictEqual(r.amount, 1200);
  assert.strictEqual(r.rule, true);
  assert.deepStrictEqual(errors, []);
  console.log("OK", JSON.stringify(r));
})().catch((e) => { console.error(e); process.exit(1); });
