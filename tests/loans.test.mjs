// Loans: payment, balance over time, paying extra.
// Run: node tests/loans.test.mjs
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";

const ctx = {};
runInNewContext(readFileSync(new URL("../js/loans.js", import.meta.url), "utf8"), ctx);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

// 2 000 000 kr, 5 %, 25 years (300 payments): the annuity is 11 692 kr (standard table)
const house = { kind: "annuity", balance: 2000000, balance_ym: "2026-12", rate: 5, end_ym: "2051-12", fee: 50, original: 2500000 };
let rows = ctx.loanSchedule(house);
assert.equal(rows.length, 300);
assert.equal(rows[0].ym, "2027-01");
near(rows[0].payment - 50, 11692, 1, "annuity");
near(rows[0].interest, 8333, 1, "first interest");
near(rows.at(-1).balance, 0, 0.5, "paid off");
// Same payment every month
near(rows[150].payment, rows[0].payment, 0.01, "annuity is level");

let f = ctx.loanFacts(house, "2026-12");
assert.equal(f.balance, 2000000);
assert.equal(f.endYm, "2051-12");
assert.equal(f.months, 300);
assert.equal(f.paidDown, 500000);
assert.equal(f.paidShare, 0.2);
near(f.interestLeft, 11692.6 * 300 - 2000000, 300, "interest left");
assert.equal(f.feesLeft, 15000);

// A year later, the balance has gone down by what the payments paid off
f = ctx.loanFacts(house, "2027-12");
near(f.balance, rows[11].balance, 1, "balance after a year");
assert.equal(f.months, 288);
assert.equal(f.endYm, "2051-12");
// Before the balance was entered: as entered
assert.equal(ctx.loanAt(house, "2026-06").balance, 2000000);

// Paying 2 000 kr extra a month: years sooner, a lot less interest
const extra = ctx.loanExtra(house, "2026-12", 2000);
assert.ok(extra.monthsSaved > 50 && extra.monthsSaved < 80, `months saved ${extra.monthsSaved}`);
assert.ok(extra.interestSaved > 300000, `interest saved ${extra.interestSaved}`);
assert.equal(extra.endYm, ctx.loanYm("2051-12", -extra.monthsSaved));
// A lump sum
const lump = ctx.loanExtra(house, "2026-12", 0, 100000);
assert.ok(lump.monthsSaved > 15 && lump.interestSaved > 100000, JSON.stringify(lump));
// Nothing extra: nothing saved
assert.deepEqual(JSON.parse(JSON.stringify(ctx.loanExtra(house, "2026-12", 0, 0))), { endYm: "2051-12", monthsSaved: 0, interestSaved: 0 });

// Serial: the same instalment, the payment falls
const car = { kind: "serial", balance: 120000, balance_ym: "2026-12", rate: 6, end_ym: "2029-12", fee: 0 };
rows = ctx.loanSchedule(car);
assert.equal(rows.length, 36);
near(rows[0].principal, 3333.33, 0.01, "instalment");
near(rows[0].interest, 600, 0.01, "interest");
assert.ok(rows[35].payment < rows[0].payment);
near(rows.at(-1).balance, 0, 0.5, "serial paid off");

// No interest: equal parts
rows = ctx.loanSchedule({ kind: "annuity", balance: 12000, balance_ym: "2026-12", rate: 0, end_ym: "2027-12", fee: 0 });
assert.equal(rows.length, 12);
near(rows[0].payment, 1000, 0.001, "zero rate");

// Paid off: nothing left
f = ctx.loanFacts({ ...car }, "2030-06");
assert.equal(f.balance, 0);
assert.equal(f.payment, 0);

// Rates as typed
assert.equal(ctx.parseRate("4,9"), 4.9);
assert.equal(ctx.parseRate(" 5.25 % "), 5.25);
assert.equal(ctx.parseRate(""), null);
assert.ok(Number.isNaN(ctx.parseRate("abc")));

console.log("loan tests: OK");
