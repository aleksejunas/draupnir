// New bills from an invoice: a short, editable name and the account they are paid from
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
    Store.saveAccount({ name: "Brukskonto", type: "spending", sort: 0 });
    Store.saveAccount({ name: "Forsikringskonto", type: "bills", sort: 1 });
    const insId = Store.accounts().find((a) => a.name === "Forsikringskonto").id;
    Store.saveItem({ kind: "expense", name: "Innbo", category: "Forsikring", type: "fixed", frequency: 1, amount: 300, mode: "bill", account_id: insId });
    const out = {
      short: [shortBillName("Bilforsikring AB12345 inkl. trafikkforsikringsavgift"), shortBillName("Hund og katt"), shortBillName("12345")],
    };
    const due = addDays(isoDate(new Date()), 5);
    const data = { sender: "Forsikring AS", name: "Forsikring AS", category: "Forsikring", amount: 1200, due, kid: "1234567890128", account_number: "",
      autopay: false, doc_type: "invoice", line_items: [], parts: [
        { text: "Bilforsikring AB12345 inkl. trafikkforsikringsavgift", amount: 900, item: "" },
        { text: "Hund og katt", amount: 300, item: "" }] };
    invoiceDialog().showModal();
    renderInvoice(data);
    const names = [...document.querySelectorAll(".invoice-part .invoice-new-name")];
    out.prefill = names.map((n) => n.value);
    out.guess = document.getElementById("invoiceAccount").value === insId;
    out.accountShown = !document.getElementById("invoiceAccount").closest(".field").hidden;
    names[1].value = "Dyreforsikring"; names[1].dispatchEvent(new Event("input"));
    document.getElementById("invoiceSaveBtn").click();
    const made = Store.items().filter((it) => it.name !== "Innbo" && it.kind === "expense");
    out.made = made.map((it) => [it.name, it.account_id === insId, it.amount]).sort();
    // Picking an existing bill hides the name, and with no new bill the account too
    const data2 = { ...data, kid: "999", amount: 1200, due: addDays(due, 31), parts: data.parts.map((p) => ({ ...p, item: "" })) };
    invoiceDialog().showModal();
    renderInvoice(data2);
    const picks = [...document.querySelectorAll(".invoice-part select")];
    const innbo = Store.items().find((it) => it.name === "Innbo").id;
    for (const p of picks) { p.value = innbo; p.dispatchEvent(new Event("change")); }
    out.hidden = [...document.querySelectorAll(".invoice-part .invoice-new-name")].every((n) => n.hidden)
      && document.getElementById("invoiceAccount").closest(".field").hidden;
    invoiceDialog().close();
    // A single invoice with «Ny regning …»: the name field shows
    renderInvoice({ ...data, kid: "777", parts: null, name: "Forsikring AS Liv", amount: 2000 });
    invoiceDialog().showModal();
    out.single = [!document.getElementById("invoiceNewName").closest(".field").hidden, document.getElementById("invoiceNewName").value];
    invoiceDialog().close();
    return out;
  });
  await browser.close();
  assert.deepStrictEqual(r.short, ["Bilforsikring", "Hund og katt", "12345"]);
  assert.deepStrictEqual(r.prefill, ["Bilforsikring", "Hund og katt"]);
  assert.strictEqual(r.guess, true);
  assert.strictEqual(r.accountShown, true);
  assert.deepStrictEqual(r.made, [["Bilforsikring", true, 900], ["Dyreforsikring", true, 300]]);
  assert.strictEqual(r.hidden, true);
  assert.deepStrictEqual(r.single, [true, "Forsikring AS Liv"]);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
