// SpareBank 1's bare card line: the merchant is read out of it, so each shop
// gets its own rule, while stored ids keep the old reading.
// Run: node tests/cardline.test.mjs
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";

const ctx = { module: { exports: {} } };
runInNewContext(readFileSync(new URL("../js/bankimport.js", import.meta.url), "utf8"), ctx);
const { bankPattern, bankIdPattern, cardText, isEmptyBankRule, isOwnTransfer } = ctx.module.exports;

assert.equal(cardText("3270 10.12 NOK 181.40 REMA 1000 GRORUD 1.0000"), "REMA 1000 GRORUD");
assert.equal(cardText("*3270 19.12 NOK 46.00 Vipps*Entur App Kurs: 1.0000"), "Vipps*Entur App");
assert.equal(cardText("*1234 03.11 USD 20.00 CLAUDE.AI SUBSCRIPTION Kurs: 10.9500"), "CLAUDE.AI SUBSCRIPTION");
assert.equal(cardText("KIWI JERIKO JERIKOVEIEN OSLO"), "KIWI JERIKO JERIKOVEIEN OSLO");

assert.equal(bankPattern("3270 10.12 NOK 181.40 REMA 1000 GRORUD 1.0000"), "rema grorud");
assert.equal(bankPattern("*3270 19.12 NOK 46.00 Vipps*Entur App Kurs: 1.0000"), "entur app");
assert.equal(bankPattern("Vipps*Entur App"), "entur app");
assert.equal(bankPattern("*3270 17.12 NOK 900.00 Revolut**4789* Kurs: 1.0000"), "revolut");
assert.equal(bankPattern("Varekjøp NETFLIX.COM 866-579 dato 03.11"), "netflix.com");

// Ids: unchanged, so nothing already stored comes in twice
assert.equal(bankIdPattern("3270 10.12 NOK 181.40 REMA 1000 GRORUD 1.0000"), ". nok .");

assert.ok(isEmptyBankRule(". nok ."));
assert.ok(isEmptyBankRule(". nok .@konto:k1"));
assert.ok(!isEmptyBankRule("rema grorud"));
assert.ok(!isEmptyBankRule("butikk:nok"));

// Without the app's accounts (no Store) a Revolut line is not a transfer
assert.equal(isOwnTransfer({ amount: -900, text: "*3270 17.12 NOK 900.00 Revolut**4789* Kurs: 1.0000" }, new Set(), ""), false);
ctx.Store = { accounts: () => [{ id: "r", name: "Revolut NOK", number: "" }, { id: "b", name: "Brukskonto", number: "1" }], setting: () => null };
assert.equal(isOwnTransfer({ amount: -900, text: "*3270 17.12 NOK 900.00 Revolut**4789* Kurs: 1.0000" }, new Set(), "1"), true);
assert.equal(isOwnTransfer({ amount: 900, text: "Revolut" }, new Set(), "1"), false);
assert.equal(isOwnTransfer({ amount: -181, text: "3270 10.12 NOK 181.40 REMA 1000 GRORUD 1.0000" }, new Set(), "1"), false);
console.log("cardline ok");
