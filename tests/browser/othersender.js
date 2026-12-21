// A Mobil B invoice on a bill with Mobil A's invoices: «Ny regning» by
// default and a warning; a deleted invoice can be read again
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
    Store.saveItem({ kind: "expense", name: "Mobil Kari", category: "Kommunikasjon", type: "fixed", mode: "bill", frequency: 1, amount: 199 });
    const mob = Store.items().find((i) => i.name === "Mobil Kari").id;
    const ym = todayYm();
    Store.saveInvoice({ id: "mobila:1", item_id: mob, ym, amount: 199, due: `${ym}-15`, creditor: "11112222333", kid: null });
    const due = addDays(isoDate(new Date()), 5);
    const data = { sender: "Mobil B", name: "Mobil B", category: "Kommunikasjon", amount: 199, due, kid: "9876543210982", account_number: "99998888777",
      autopay: false, doc_type: "invoice", line_items: [], parts: [], item: mob };
    invoiceDialog().showModal();
    renderInvoice(data);
    const sel = document.getElementById("invoiceItem");
    const out = { preselect: sel.value };
    sel.value = mob; sel.dispatchEvent(new Event("change"));
    const warn = document.querySelector("#invoiceBody .invoice-warn");
    out.warn = !warn.hidden && /annen avsender/.test(warn.textContent);
    sel.value = ""; sel.dispatchEvent(new Event("change"));
    out.noWarn = warn.hidden;
    document.getElementById("invoiceSaveBtn").click();
    const tel = Store.invoices().find((x) => x.creditor !== "11112222333");
    out.newBill = Store.item(tel.item_id).name;
    // Delete it, read again: allowed
    Store.deleteInvoice ? Store.deleteInvoice(tel.id) : Store.saveInvoice({ ...tel, deleted: 1 });
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    invoiceDialog().showModal();
    renderInvoice(data);
    out.again = !/lest inn før/.test(document.getElementById("invoiceBody").textContent);
    // Same sender as the bill's invoices: Claude's choice stands
    invoiceDialog().close();
    renderInvoice({ ...data, sender: "Mobil A", account_number: "11112222333", kid: "9", due: addDays(due, 31) });
    out.same = document.getElementById("invoiceItem").value === mob;
    return out;
  });
  await browser.close();
  assert.deepStrictEqual(r, { preselect: "", warn: true, noWarn: true, newBill: "Mobil B", again: true, same: true });
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
