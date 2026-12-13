// Money given to someone who shops for you: the rest, and which bank
// transactions belong to an open advance.
// Run: node tests/advance.test.mjs
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";

const ctx = {
  daysBetween: (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000),
  bankPattern: (t) => t.toLowerCase().trim(),
};
runInNewContext(readFileSync(new URL("../js/advance.js", import.meta.url), "utf8"), ctx);

const adv = { id: "a1", date: "2026-12-13", amount: 350, counterparty: "12345678903", tx_id: null };
const food = { advance_id: "a1", amount: 170 };

// 350 given, 170 bought, 180 back: nothing left
let f = ctx.advanceFigures(adv, [food, { advance_id: "x", amount: 99 }], []);
assert.deepEqual({ ...f }, { spent: 170, moved: 0, rest: 180 });
f = ctx.advanceFigures(adv, [food], [{ advance_id: "a1", kind: "back", amount: 180 }]);
assert.equal(f.rest, 0);
// Partly back: 100 now, 80 later
f = ctx.advanceFigures(adv, [food], [{ advance_id: "a1", kind: "cash", amount: 100 }]);
assert.equal(f.rest, 80);
// Bought for more than they got: you owe 30, then pay it
f = ctx.advanceFigures(adv, [{ advance_id: "a1", amount: 380 }], []);
assert.equal(f.rest, -30);
f = ctx.advanceFigures(adv, [{ advance_id: "a1", amount: 380 }], [{ advance_id: "a1", kind: "paid", amount: -30 }]);
assert.equal(f.rest, 0);

// Bank: the money out (same amount, ±4 days, none linked yet)
const open = [{ adv, rest: 180 }];
assert.equal(ctx.advanceForTx({ date: "2026-12-14", amount: -350, text: "Til Sønnen" }, open)?.id, "a1");
assert.equal(ctx.advanceForTx({ date: "2026-12-20", amount: -350, text: "Til Sønnen" }, open), null, "too late");
assert.equal(ctx.advanceForTx({ date: "2026-12-14", amount: -349, text: "Til Sønnen" }, open), null, "other amount");
assert.equal(ctx.advanceForTx({ date: "2026-12-14", amount: -350, text: "x" }, [{ adv: { ...adv, tx_id: "t1" }, rest: 180 }]), null, "linked already");
// Back from the same counterparty, at most the rest, within 30 days
assert.equal(ctx.advanceForTx({ date: "2026-12-15", amount: 180, text: "Fra Sønnen", counterparty: "12345678903" }, open)?.id, "a1");
assert.equal(ctx.advanceForTx({ date: "2026-12-15", amount: 500, text: "Fra Sønnen", counterparty: "12345678903" }, open), null, "more than the rest");
assert.equal(ctx.advanceForTx({ date: "2026-12-15", amount: 180, text: "Lønn", counterparty: "99999999999" }, open), null, "someone else");
assert.equal(ctx.advanceForTx({ date: "2026-12-10", amount: 180, text: "x", counterparty: "12345678903" }, open), null, "before it was given");
assert.equal(ctx.advanceForTx({ date: "2027-02-01", amount: 180, text: "x", counterparty: "12345678903" }, open), null, "too long after");
// Without an account number: the bank text
const vipps = { ...adv, counterparty: "vipps sønnen" };
assert.equal(ctx.advanceForTx({ date: "2026-12-15", amount: 180, text: "Vipps Sønnen" }, [{ adv: vipps, rest: 180 }])?.id, "a1");
console.log("advance: ok");
