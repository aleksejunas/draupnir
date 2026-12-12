// Reading invoices and reminders: no duplicates, one invoice per month.
// Run: node tests/invoice.test.mjs
// Loads the plain functions of js/invoice.js (no page, no database) and
// imports the extraction results in tests/fixtures/invoices in every order.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";

const root = new URL("..", import.meta.url);
const ctx = { crypto: globalThis.crypto };
runInNewContext(readFileSync(new URL("js/invoice.js", root), "utf8"), ctx);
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
assert.equal(oct.kid, "00000000000022906335");

r = importAll(["reminder-sep-oct", "reminder-sep", "giro-nov", "giro-oct"]);
expectThree(r, ["reverse"]);
assert.deepEqual(r.statuses, ["new", "update", "new", "update"]);
// The shared KID of a reminder names no single invoice, so it is not stored
assert.ok(r.rows.every((x) => x.kid !== "30000018381600000002"));

// Every other order too
const names = ["giro-oct", "giro-nov", "reminder-sep", "reminder-sep-oct"];
const orders = (list) => (list.length <= 1 ? [list] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((o) => [x, ...o])));
for (const order of orders(names)) expectThree(importAll(order), order);

// The same document twice is turned away
r = importAll(["reminder-sep-oct", "reminder-sep-oct", "giro-oct", "giro-oct"]);
assert.deepEqual(r.statuses, ["new", "duplicate", "update", "duplicate"]);
assert.equal(r.rows.length, 2);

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

// Grouped for reading, copied without spaces
assert.equal(ctx.groupedDigits("90010601494", true), "9001 06 01494");
assert.equal(ctx.groupedDigits("30000018381600000002", false), "30000 01838 16000 00002");

console.log("invoice tests: OK");
