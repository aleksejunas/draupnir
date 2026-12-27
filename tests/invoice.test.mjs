// Reading invoices and reminders: no duplicates, one invoice per month.
// Run: node tests/invoice.test.mjs
// Loads the plain functions of js/invoice.js (no page, no database) and
// imports the extraction results in tests/fixtures/invoices in every order.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";

const root = new URL("..", import.meta.url);
const ctx = { crypto: globalThis.crypto };
// Both files in one context, as in the page
runInNewContext(["js/amounts.js", "js/invoice.js"].map((f) => readFileSync(new URL(f, root), "utf8")).join("\n"), ctx);
const fixture = (name) => JSON.parse(readFileSync(new URL(`tests/fixtures/invoices/${name}.json`, root), "utf8"));
const TODAY = "2026-12-12";
// Values from the other context, as plain ones of this one
const plain = (v) => JSON.parse(JSON.stringify(v));

// What the dialog does on «Lagre», on a plain list of rows
function importAll(names) {
  const rows = new Map();
  const seen = new Set();
  const statuses = names.map((name) => {
    const plan = ctx.planInvoiceImport(fixture(name), [...rows.values()], (fp) => seen.has(fp), TODAY);
    if (plan.status !== "duplicate") {
      for (const r of ctx.invoiceRows(plan, "fagforening")) rows.set(r.id, r);
      seen.add(plan.fingerprint);
    }
    return plan.status;
  });
  return { rows: [...rows.values()].sort((a, b) => a.ym.localeCompare(b.ym)), statuses };
}

const expectThree = ({ rows }, order) => {
  assert.deepEqual(rows.map((r) => [r.ym, r.amount]), [["2026-09", 211], ["2026-10", 211], ["2026-11", 211]], order.join(", "));
  const sums = ctx.invoiceSums(rows, []);
  assert.deepEqual(plain([...sums.values()]), [211, 211, 211]);
};

// The order in the task, and the opposite
let r = importAll(["giro-oct", "giro-nov", "reminder-sep", "reminder-sep-oct"]);
expectThree(r, ["giro-oct", "giro-nov", "reminder-sep", "reminder-sep-oct"]);
assert.deepEqual(r.statuses, ["new", "new", "new", "update"]);
// What the reminder filled in: October now has the invoice number, and keeps the giro's KID
const oct = r.rows.find((x) => x.ym === "2026-10");
assert.equal(oct.invoice_no, "2290633");
assert.ok(ctx.kidList(oct).includes("00000000000022906335"));

r = importAll(["reminder-sep-oct", "reminder-sep", "giro-nov", "giro-oct"]);
expectThree(r, ["reverse"]);
assert.deepEqual(r.statuses, ["new", "update", "new", "update"]);
// The reminder's KID is kept on the invoices it was for (to link its payment), with the giros' own
const kidsOf = (ym) => ctx.kidList(r.rows.find((x) => x.ym === ym)).sort();
assert.deepEqual(plain(kidsOf("2026-09")), ["30000018381600000002"]);
assert.deepEqual(plain(kidsOf("2026-10")), ["00000000000022906335", "30000018381600000002"]);
assert.deepEqual(plain(kidsOf("2026-11")), ["00000000000023248851"]);

// Every other order too
const names = ["giro-oct", "giro-nov", "reminder-sep", "reminder-sep-oct"];
const orders = (list) => (list.length <= 1 ? [list] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((o) => [x, ...o])));
for (const order of orders(names)) expectThree(importAll(order), order);

// The same document twice is turned away
r = importAll(["reminder-sep-oct", "reminder-sep-oct", "giro-oct", "giro-oct"]);
assert.deepEqual(r.statuses, ["new", "duplicate", "update", "duplicate"]);
assert.equal(r.rows.length, 2);
// … but once its invoices are deleted (put on the wrong bill), it can be read again
assert.equal(ctx.planInvoiceImport(fixture("giro-oct"), [], () => true, TODAY).status, "new");

// The purring itself: two lines in their own months, the total 422 kr, no due date of its own
const plan = ctx.planInvoiceImport(fixture("reminder-sep-oct"), [], () => false, TODAY);
assert.equal(plan.total, 422);
assert.deepEqual(plain(plan.lines).map((l) => [l.invoice_no, l.ym, l.amount, l.due]),
  [["2257391", "2026-09", 211, "2026-09-20"], ["2290633", "2026-10", 211, "2026-10-20"]]);
assert.equal(plan.creditor, "90010601494");

// An answer without lines (one amount and a due date) is one invoice in the due month
const giro = ctx.planInvoiceImport({ doc_type: "invoice", sender: "Fjordkraft", amount: 1482.5, due: "2026-12-28", kid: "", account_number: "" },
  [], () => false, TODAY);
assert.deepEqual(plain(giro.lines).map((l) => [l.ym, l.amount]), [["2026-12", 1483]]);
assert.equal(giro.creditor, "fjordkraft");

// A mobile bill over two months (October's purchases, November's subscription)
// counts in the month it is due; a one-month period keeps its own month
const mobile = (start, end, due) => plain(ctx.planInvoiceImport({ doc_type: "invoice", sender: "Mobil A", amount: 465, due, kid: "", account_number: "",
  line_items: [{ invoice_no: `M-${due}`, period_start: start, period_end: end, due, amount: 465 }] }, [], () => false, TODAY).lines).map((l) => l.ym);
assert.deepEqual(mobile("2026-10-01", "2026-11-30", "2026-11-15"), ["2026-11"]);
assert.deepEqual(mobile("2026-11-01", "2026-12-31", "2026-12-15"), ["2026-12"]);
assert.deepEqual(mobile("2026-09-01", "2026-09-30", "2026-10-20"), ["2026-09"]);

// Grouped for reading, copied without spaces
assert.equal(ctx.groupedDigits("90010601494", true), "9001 06 01494");
assert.equal(ctx.groupedDigits("30000018381600000002", false), "30000 01838 16000 00002");

// ---- Phase 2: bank payments and invoices ----

const HK = "90010601494";
const REMINDER_KID = "30000018381600000002";
const NOV_KID = "00000000000023248851";
const ITEM = "fagforening";
const invoices = importAll(["giro-oct", "giro-nov", "reminder-sep", "reminder-sep-oct"]).rows;

// What fetching does for each transaction (invoice.js autoLinkTx): linked once, exactly or not at all
function fetchBank(txs, allocations) {
  for (const t of txs) {
    if (t.manual || allocations.some((a) => a.tx_id === t.id)) continue;
    for (const p of ctx.matchPayment(t, invoices, allocations) || []) allocations.push({ tx_id: t.id, tx_date: t.date, invoice_id: p.id, amount: p.amount });
  }
  return allocations;
}
// What a month shows (db.js readActuals with amounts.js)
function month(ym, txs, allocations, overrides = []) {
  const allocated = new Map();
  for (const a of allocations) allocated.set(a.tx_id, (allocated.get(a.tx_id) || 0) + a.amount);
  const res = ctx.monthAmounts({ overrides, invoices: invoices.filter((r) => r.ym === ym),
    transactions: txs.filter((t) => t.date.slice(0, 7) === ym), allocated, kinds: new Map([[ITEM, "expense"]]) });
  return { amount: res.amounts.get(ITEM) ?? null, source: res.source.get(ITEM) ?? null };
}
const status = (allocations) => invoices.map((r) => `${r.ym.slice(5)}:${ctx.invoiceStatus(r, allocations).state}`);

// 1. 422 kr with the reminder's KID: September and October paid, November not; each month 211
const t422 = { id: "t422", date: "2026-11-25", amount: -422, kid: REMINDER_KID, counterparty: HK, item_id: ITEM };
let allocations = fetchBank([t422], []);
assert.deepEqual(status(allocations), ["09:paid", "10:paid", "11:unpaid"]);
for (const ym of ["2026-09", "2026-10", "2026-11"]) assert.deepEqual(month(ym, [t422], allocations), { amount: 211, source: "invoices" }, ym);

// 2. Then 211 kr with November's KID: all paid
const t211 = { id: "t211", date: "2026-12-04", amount: -211, kid: NOV_KID, counterparty: HK, item_id: ITEM };
allocations = fetchBank([t422, t211], allocations);
assert.deepEqual(status(allocations), ["09:paid", "10:paid", "11:paid"]);

// 3. 300 kr to HK pays no whole invoices: not linked, and counts for its own month (no invoices there)
const t300 = { id: "t300", date: "2026-12-06", amount: -300, kid: null, counterparty: HK, item_id: ITEM };
let fresh = fetchBank([t300], []);
assert.deepEqual(fresh, []);
assert.deepEqual(month("2026-12", [t300], fresh), { amount: 300, source: "bank" });
// With a KID that matches but an amount that doesn't: still not linked
assert.equal(ctx.matchPayment({ ...t300, kid: REMINDER_KID }, invoices, []), null);

// 4. Fetching twice links nothing twice
allocations = fetchBank([t422, t211], fetchBank([t422, t211], []));
assert.equal(allocations.length, 3);
assert.deepEqual(status(allocations), ["09:paid", "10:paid", "11:paid"]);

// 5. A payment in another month doesn't change a month's amount: November is
// 211 (its invoice), though 422 kr was paid in November; December gets nothing
// from the 211 kr that paid November's invoice
assert.deepEqual(month("2026-11", [t422, t211], allocations), { amount: 211, source: "invoices" });
assert.deepEqual(month("2026-12", [t422, t211], allocations), { amount: null, source: null });

// «Merk betalt» before the bank drew it: the bank's payment still finds the
// invoices it pays (and takes the place of the mark), but a payment that pays
// an open invoice goes there first
{
  const marked = invoices.filter((r) => r.ym <= "2026-10").map((r) => ({ id: `manual:2026-12-01|${r.id}`, tx_id: "manual:2026-12-01", tx_date: "2026-12-01", invoice_id: r.id, amount: r.amount }));
  assert.deepEqual(plain(ctx.matchBankPayment({ amount: -422, kid: null, counterparty: HK }, invoices, marked)).map((p) => p.amount), [211, 211]);
  const all = invoices.map((r) => ({ id: `manual:2026-12-01|${r.id}`, tx_id: "manual:2026-12-01", tx_date: "2026-12-01", invoice_id: r.id, amount: r.amount }));
  assert.equal(ctx.matchPayment({ amount: -422, kid: null, counterparty: HK }, invoices, all), null);
  assert.deepEqual(plain(ctx.matchBankPayment({ amount: -422, kid: null, counterparty: HK }, invoices, all)).map((p) => p.amount), [211, 211]);
}

// Without a KID, the account number links when the amount is the oldest unpaid
assert.deepEqual(plain(ctx.matchPayment({ amount: -422, kid: null, counterparty: HK }, invoices, [])).map((p) => p.amount), [211, 211]);
assert.equal(ctx.matchPayment({ amount: -211, kid: null, counterparty: "12345678903" }, invoices, []), null);
// Money in is never linked
assert.equal(ctx.matchPayment({ amount: 422, kid: REMINDER_KID, counterparty: HK }, invoices, []), null);
// Typed in by hand wins over invoices and the bank
assert.deepEqual(month("2026-11", [t422], allocations, [{ item_id: ITEM, amount: 500 }]), { amount: 500, source: "manual" });

// KID and account number out of a transaction
const kids = new Set([REMINDER_KID, NOV_KID]);
assert.equal(ctx.txKid({ text: "HK NORGE KID 3000 0018 3816 0000 0002", ref: "" }, kids), REMINDER_KID);
assert.equal(ctx.txKid({ text: "Giro", ref: "00000000000023248851" }, kids), NOV_KID);
assert.equal(ctx.txKid({ text: "REMA 1000 12345" }, kids), null);
assert.equal(ctx.txCounterparty({ amount: -422, to: "NO93 9001 0601 494" }), "90010601494");
assert.equal(ctx.txCounterparty({ amount: -422, to: "9001.06.01494" }), HK);

// ---- Many documents at once: the payment list ----

const docs = (...names) => names.map((name) => ({ name, data: fixture(name) }));
const summary = (list) => ({
  pay: list.payments.map((p) => `${p.doc.name}:${p.amount}`),
  skip: list.skipped.map((x) => `${x.doc.name}:${x.reason}`).sort(),
  likelyPaid: list.likelyPaid.map((l) => l.ym),
  total: list.total,
});

// All four, in every order: pay the newest reminder (September and October) and November's giro
for (const order of orders(names)) {
  const list = summary(ctx.paymentList(docs(...order), [], [], TODAY));
  assert.deepEqual(plain(list), {
    pay: ["reminder-sep-oct:422", "giro-nov:211"],
    skip: ["giro-oct:Er med i purringen reminder-sep-oct", "reminder-sep:Er med i purringen reminder-sep-oct"],
    likelyPaid: [], total: 633,
  }, order.join(", "));
}

// The newest reminder has only September: October, due before it and not in it, was likely paid
const lateSep = { name: "reminder-sep-late", data: { ...fixture("reminder-sep"), issue_date: "2026-11-10", amount: 211 } };
let list = summary(ctx.paymentList([...docs("giro-oct", "giro-nov", "reminder-sep-oct"), lateSep], [], [], TODAY));
assert.deepEqual(plain(list.pay), ["reminder-sep-late:211", "giro-nov:211"]);
assert.deepEqual(plain(list.likelyPaid), ["2026-10"]);
assert.ok(list.skip.includes("giro-oct:Er trolig betalt") && list.skip.includes("reminder-sep-oct:Er med i purringen reminder-sep-late"), list.skip);

// September is paid already (stored, with a payment): the reminder is paid less that, and says so
const stored = importAll(["reminder-sep"]).rows.map((r) => ({ ...r, item_id: "fagforening" }));
const sepPaid = [{ tx_id: "t", tx_date: "2026-10-30", invoice_id: stored[0].id, amount: 211 }];
const full = ctx.paymentList(docs("reminder-sep-oct", "giro-nov"), stored, sepPaid, TODAY);
assert.deepEqual(plain(summary(full).pay), ["reminder-sep-oct:211", "giro-nov:211"]);
assert.match(full.payments[0].note, /faktura 2257391, som er betalt: betal 211 kr/);
assert.deepEqual(plain(full.paid.map((l) => l.ym)), ["2026-09"]);

// The same file twice is counted once; «Snarest» (a reminder without a due date) comes first
list = ctx.paymentList(docs("giro-nov", "reminder-sep-oct", "reminder-sep-oct"), [], [], TODAY);
assert.deepEqual(plain(summary(list).pay), ["reminder-sep-oct:422", "giro-nov:211"]);
assert.ok(summary(list).skip.includes("reminder-sep-oct:Samme dokument to ganger"));

// ---- One invoice over several bills (insurances) ----

const insurance = fixture("insurance");
const plan1 = ctx.planInvoiceImport(insurance, [], () => false, TODAY);
let ins = plain(ctx.invoiceRows(plan1, "fallback"));
// Three rows, one per bill, sharing the invoice, its KID and month
assert.deepEqual(ins.map((x) => [x.item_id, x.amount, x.part, x.doc, x.ym]), [
  ["bil", 1500, "Bilforsikring", "15030512345:F88123", "2026-12"],
  ["hus", 1200, "Husforsikring", "15030512345:F88123", "2026-12"],
  ["innbo", 700, "Innbo", "15030512345:F88123", "2026-12"],
]);
assert.ok(ins.every((x) => x.kid === "1234567890128" && x.autopay === 0));
// The month's amount per bill
// Money back on a bill (Norgespris from the grid company) lowers the month, with or without an invoice
{
  const kinds = new Map([["strom", "expense"], ["lonn", "income"]]);
  const refund = { id: "grid", item_id: "strom", amount: 1800 };
  let m = ctx.monthAmounts({ invoices: [{ item_id: "strom", amount: 3000 }], transactions: [refund], kinds });
  assert.equal(m.amounts.get("strom"), 1200);
  assert.equal(m.source.get("strom"), "invoices");
  m = ctx.monthAmounts({ transactions: [{ id: "pay", item_id: "strom", amount: -3000 }, refund], kinds });
  assert.equal(m.amounts.get("strom"), 1200);
  m = ctx.monthAmounts({ transactions: [{ id: "l", item_id: "lonn", amount: 9000 }], kinds });
  assert.equal(m.amounts.get("lonn"), 9000);
}
const insMonth = ctx.monthAmounts({ overrides: [], invoices: ins, transactions: [], allocated: new Map(), kinds: new Map() });
assert.deepEqual(plain([...insMonth.amounts]), [["bil", 1500], ["hus", 1200], ["innbo", 700]]);
// Read again: the same invoice (one, not three), nothing new
const again = ctx.planInvoiceImport(insurance, ins, () => false, TODAY);
assert.equal(again.status, "update");
assert.equal(again.lines[0].match.amount, 3400);
assert.equal(ctx.invoiceRows(again, "x").length, 3);
// Chosen by hand: two parts on one bill make one row; a part left unchosen goes on the fallback
ins = plain(ctx.invoiceRows(plan1, "fallback", [{ parts: [{ text: "Bil", amount: 1500, item: "bil" }, { text: "Hus", amount: 1200, item: "bil" }, { text: "Innbo", amount: 700, item: "" }] }]));
assert.deepEqual(ins.map((x) => [x.item_id, x.amount, x.part]), [["bil", 2700, "Bil, Hus"], ["fallback", 700, "Innbo"]]);
// Parts that don't add up: the rest on the first
ins = plain(ctx.invoiceRows(plan1, "x", [{ parts: [{ amount: 1500, item: "bil" }, { amount: 1800, item: "hus" }] }]));
assert.deepEqual(ins.map((x) => x.amount), [1600, 1800]);
ins = plain(ctx.invoiceRows(plan1, "fallback"));
// A reminder for it (same invoice number, with a fee): the same three rows get its KID
const reminder = { ...insurance, doc_type: "reminder", issue_date: "2026-12-28", due: "", kid: "9999999999995", parts: [], amount: 3470,
  line_items: [{ invoice_no: "F88123", period_start: "", period_end: "", due: "2026-12-20", amount: 3400 }, { invoice_no: "", period_start: "", period_end: "", due: "", amount: 70 }] };
const rplan = ctx.planInvoiceImport(reminder, ins, () => false, TODAY);
assert.equal(rplan.lines[0].match.id, "15030512345:F88123");
const reminded = plain(ctx.invoiceRows(rplan, "bil")).filter((x) => x.doc);
assert.equal(reminded.length, 3);
assert.ok(reminded.every((x) => ctx.kidList(x).includes("9999999999995")));
// One bank payment of the whole invoice pays all three; a payment of one part's amount pays none
const paid = plain(ctx.matchPayment({ amount: -3400, kid: "1234567890128" }, ins, []));
assert.deepEqual(paid.map((p) => p.amount), [1500, 1200, 700]);
assert.equal(ctx.matchPayment({ amount: -1500, kid: "1234567890128" }, ins, []), null);
assert.equal(ctx.matchPayment({ amount: -1500, counterparty: "15030512345" }, ins, []), null);
// Rounding: a payment a krone or two off the sum still pays the whole invoice, by KID or payee
assert.deepEqual(plain(ctx.matchPayment({ amount: -3401, kid: "1234567890128" }, ins, [])).map((p) => p.amount), [1500, 1200, 700]);
assert.deepEqual(plain(ctx.matchPayment({ amount: -3398, counterparty: "15030512345" }, ins, [])).map((p) => p.amount), [1500, 1200, 700]);
assert.equal(ctx.matchPayment({ amount: -3403, kid: "1234567890128" }, ins, []), null);
assert.equal(ctx.matchPayment({ amount: -3401, kid: null, counterparty: "12345678903" }, ins, []), null);
const allocs = paid.map((p) => ({ invoice_id: p.id, amount: p.amount, tx_date: "2026-12-19" }));
assert.equal(ctx.invoiceStatus(ctx.invoiceDocs(ins)[0], allocs).state, "paid");
// The payment list: one payment of 3 400 kr …
list = ctx.paymentList([{ name: "forsikring", data: insurance }, ...docs("giro-nov")], [], [], TODAY);
assert.deepEqual(plain(summary(list).pay), ["giro-nov:211", "forsikring:3400"]);
assert.deepEqual(plain(list.payments[1].lines.map((l) => l.amount)), [3400]);
// … and by AvtaleGiro: drawn automatically, nothing to pay
list = ctx.paymentList([{ name: "forsikring", data: { ...insurance, autopay: true } }], [], [], TODAY);
assert.equal(list.total, 0);
assert.deepEqual(plain(list.auto.map((p) => `${p.doc.name}:${p.amount}`)), ["forsikring:3400"]);
assert.equal(plain(ctx.invoiceRows(ctx.planInvoiceImport({ ...insurance, autopay: true }, [], () => false, TODAY), "x"))[0].autopay, 1);
// Stored and paid: left out
list = ctx.paymentList([{ name: "forsikring", data: insurance }], ins, allocs, TODAY);
assert.deepEqual(plain(summary(list).skip), ["forsikring:Er betalt"]);

console.log("invoice tests: OK");
