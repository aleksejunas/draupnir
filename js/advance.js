// Money given to someone who shops for you («forskudd»): 350 kr to a son who
// buys food for 170 kr and has 180 kr left. Only what was bought counts, on
// its items, as ordinary purchases (purchases.advance_id). The money out (the
// bank transaction) and what comes back count on no item: the advance is open
// until the rest is 0.
//
// rest = amount − purchases − moves. Moves: back (to the account), cash
// (handed back) and paid (you paid them what they put in themselves, a
// negative amount). A rest below 0: you owe them.
//
// The bank: an outgoing transaction is linked to an open advance of the same
// amount (±4 days) without one, and an incoming one from the same counterparty
// (at most the rest, within 30 days) becomes «back». Both are "f" in bankseen,
// with the advance's id in `f`, and count on no item.

// ---- Plain logic ----

// The key a transaction's other party is known by: account number, else the text
function advanceKey(tx) {
  if (tx.counterparty) return tx.counterparty;
  const n = typeof txCounterparty === "function" && (tx.to || tx.from) ? txCounterparty(tx) : null;
  return n || bankPattern(tx.text || "");
}

// -> { spent, moved, rest }
function advanceFigures(adv, purchases, moves) {
  const spent = purchases.filter((p) => p.advance_id === adv.id).reduce((s, p) => s + p.amount, 0);
  const moved = moves.filter((m) => m.advance_id === adv.id).reduce((s, m) => s + m.amount, 0);
  return { spent, moved, rest: adv.amount - spent - moved };
}

// The open advance a bank transaction belongs to, or null.
// open: [{ adv, rest }]
function advanceForTx(tx, open) {
  if (tx.amount < 0) {
    return open.find(({ adv }) => !adv.tx_id && adv.amount === -Math.round(tx.amount)
      && Math.abs(daysBetween(adv.date, tx.date)) <= 4)?.adv || null;
  }
  const key = advanceKey(tx);
  return open.find(({ adv, rest }) => key && adv.counterparty === key && rest > 0 && tx.amount <= rest + 1
    && tx.date >= adv.date && daysBetween(adv.date, tx.date) <= 30)?.adv || null;
}

// ---- With the store ----

function advanceList() {
  const purchases = Store.purchases();
  const moves = Store.advanceMoves();
  return Store.advances().map((adv) => ({ adv, ...advanceFigures(adv, purchases, moves) }));
}

// Someone else's advance from a private account is theirs alone
function advanceHidden(adv) {
  return !!(adv.person_id && adv.person_id !== me && adv.account_id && typeof bankPrivatePerson === "function"
    && bankPrivatePerson(adv.account_id) === adv.person_id);
}

function openAdvances() {
  return advanceList().filter((x) => x.rest !== 0 && !advanceHidden(x.adv));
}

function advanceLabel(adv) {
  return adv.name || "noen";
}

// A bank transaction put on an advance ("new": a new one, named `name`).
// The same transaction twice does nothing. -> the advance's id
function linkAdvanceTx(advanceId, tx, txId, accountId, name = "") {
  // From a locked private account: the id says nothing of the bank's text (seal.js)
  const owner = typeof sealOwner === "function" && accountId && typeof bankPrivatePerson === "function"
    ? sealOwner(bankPrivatePerson(accountId), null) : null;
  if (owner) txId = privId(txId, owner);
  const all = Store.advances();
  if (all.some((a) => a.tx_id === txId) || Store.advanceMoves().some((m) => m.tx_id === txId)) {
    return all.find((a) => a.tx_id === txId)?.id || Store.advanceMoves().find((m) => m.tx_id === txId).advance_id;
  }
  const amount = Math.round(tx.amount);
  if (advanceId === "new" || !advanceId) {
    return Store.saveAdvance({ date: tx.date, name: name.trim() || "Forskudd", amount: -amount, account_id: accountId || null,
      person_id: me || null, counterparty: advanceKey(tx), tx_id: txId });
  }
  const adv = all.find((a) => a.id === advanceId);
  if (!adv) return null;
  // The money out of an advance logged by hand first
  if (amount < 0 && !adv.tx_id && adv.amount === -amount) {
    Store.saveAdvance({ ...adv, tx_id: txId, account_id: adv.account_id || accountId || null, counterparty: adv.counterparty || advanceKey(tx) });
    return adv.id;
  }
  // Back from them, or (out) you paying them what they put in
  Store.saveAdvanceMove({ advance_id: adv.id, date: tx.date, kind: amount > 0 ? "back" : "paid", amount, tx_id: txId });
  if (amount > 0 && !adv.counterparty) Store.saveAdvance({ ...adv, counterparty: advanceKey(tx) });
  return adv.id;
}

// The bank feed's "f" entries of an account linked (once each)
function syncAdvanceTxs(accountId, seenTx) {
  for (const [id, e] of Object.entries(seenTx || {})) {
    if (e.s !== "f" || !e.f) continue;
    linkAdvanceTx(e.f, { date: e.d, amount: e.a, text: e.t, counterparty: e.r || null }, id, accountId);
  }
}

// Choices in the import dialog: "adv:new" or "adv:<id>"
function advanceOptions(kind) {
  const open = openAdvances();
  if (kind === "expense") {
    return [el("optgroup", { label: "Forskudd" },
      el("option", { value: "adv:new", text: "Penger til noen som handler for meg …" }),
      ...open.map(({ adv }) => el("option", { value: `adv:${adv.id}`, text: `Mer til ${advanceLabel(adv)} (forskudd)` })))];
  }
  return open.filter((x) => x.rest > 0).length ? [el("optgroup", { label: "Forskudd" },
    ...open.filter((x) => x.rest > 0).map(({ adv, rest }) => el("option", { value: `adv:${adv.id}`, text: `Tilbake fra ${advanceLabel(adv)} (igjen ${kr(rest)})` })))] : [];
}

// The name an earlier advance to the same party had
function advanceNameFor(tx) {
  const key = advanceKey(tx);
  return (key && Store.advances().filter((a) => a.counterparty === key).sort((a, b) => b.date.localeCompare(a.date))[0]?.name) || "";
}

// ---- The card on Oversikt ----

// The next purchase sheet opens paid with this advance
let advanceForNextPurchase = null;

function renderAdvances() {
  const box = document.getElementById("advanceCards");
  if (!box) return;
  const open = openAdvances().sort((a, b) => a.adv.date.localeCompare(b.adv.date));
  box.replaceChildren(...open.map(({ adv, spent, rest }) => {
    const owe = rest < 0;
    const actions = el("div", { class: "advance-actions" });
    const show = (node) => actions.replaceChildren(node);
    const buttons = () => [
      el("button", { type: "button", class: "btn-primary small-btn", text: "Legg til kjøp",
        onclick: () => { advanceForNextPurchase = { id: adv.id, at: Date.now() }; openPurchaseDialog(); } }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Kvittering",
        onclick: () => { advanceForNextPurchase = { id: adv.id, at: Date.now() }; document.getElementById("receiptCamera").click(); } }),
      owe ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Betalt kontant",
        onclick: () => { Store.saveAdvanceMove({ advance_id: adv.id, date: isoDate(new Date()), kind: "paid", amount: rest }); render(); showToast(`Gjort opp med ${advanceLabel(adv)}`, () => undoSteps(1)); } }) : null,
      !owe ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Fått kontant",
        onclick: () => show(cashForm()) }) : null,
      !owe ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Får beholde",
        onclick: () => show(keepForm()) }) : null,
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Slett",
        onclick: () => { Store.deleteAdvance(adv.id); render(); showToast("Forskuddet er slettet", () => undoSteps(1)); } }),
    ].filter(Boolean);
    const cashForm = () => {
      const input = el("input", { type: "text", inputmode: "decimal", class: "amount-input", value: String(rest), "aria-label": "Beløp" });
      return el("form", { class: "advance-form", onsubmit: (e) => {
        e.preventDefault();
        const v = Math.round(parseAmount(input.value));
        if (!(v > 0)) { input.classList.add("invalid"); return; }
        Store.saveAdvanceMove({ advance_id: adv.id, date: isoDate(new Date()), kind: "cash", amount: v });
        render();
        showToast(`Fått ${kr(v)} kontant fra ${advanceLabel(adv)}`, () => undoSteps(1));
      } }, el("span", { text: "Fått kontant" }), input, el("span", { text: "kr" }),
      el("button", { type: "submit", class: "btn-primary small-btn", text: "Lagre" }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Avbryt", onclick: () => actions.replaceChildren(...buttons()) }));
    };
    const keepForm = () => {
      const items = purchaseItemsRanked();
      const sel = el("select", { "aria-label": "Post" }, ...items.map((it) => el("option", { value: it.id, text: it.name })));
      const pocket = items.find((it) => /lommepenger/i.test(it.name));
      if (pocket) sel.value = pocket.id;
      return el("form", { class: "advance-form", onsubmit: (e) => {
        e.preventDefault();
        if (!sel.value) return;
        advanceKeep(adv, rest, sel.value);
        render();
        showToast(`${advanceLabel(adv)} får beholde ${kr(rest)} · ført på ${Store.itemName(sel.value)}`, () => undoSteps(1));
      } }, el("span", { text: `${kr(rest)} føres på` }), sel,
      el("button", { type: "submit", class: "btn-primary small-btn", text: "Lagre" }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Avbryt", onclick: () => actions.replaceChildren(...buttons()) }));
    };
    actions.replaceChildren(...buttons());
    return el("div", { class: "card advance-card" },
      // The name came from the bank's text («Privat»): tap it to change it
      el("h2", { class: "advance-title" }, "Penger ute hos ",
        (() => {
          const input = nameInput({ name: advanceLabel(adv) }, "den som fikk pengene", (name) => {
            Store.saveAdvance({ ...adv, name });
            showToast(`Heter nå ${name}`, () => undoSteps(1));
          });
          input.classList.add("advance-name");
          input.title = "Trykk for å endre navnet";
          return input;
        })()),
      el("p", { class: "advance-figures" },
        `${kr(adv.amount)} gitt ${Number(adv.date.slice(8))}.${Number(adv.date.slice(5, 7))}. · brukt ${kr(spent)} · `,
        el("b", { text: owe ? `du skylder ${advanceLabel(adv)} ${kr(-rest)}` : `igjen ${kr(rest)}` })),
      el("p", { class: "muted small", text: owe
        ? "Det ble handlet for mer enn pengene som ble gitt. Betaler du på konto, velg forskuddet for overføringen i «Til godkjenning»."
        : "Bare det som ble kjøpt, teller på postene. Kommer resten tilbake på konto, kjennes det igjen fra banken." }),
      actions);
  }));
}

// The rest stays with them: a purchase on `itemId`, paid with the advance
function advanceKeep(adv, amount, itemId) {
  const id = crypto.randomUUID();
  Store.saveReceipt(id, [{ date: isoDate(new Date()), store: `${advanceLabel(adv)} fikk beholde`, item_id: itemId, amount,
    source: "manual", account_id: adv.account_id || null, advance_id: adv.id,
    private_person: adv.account_id && typeof bankPrivatePerson === "function" ? bankPrivatePerson(adv.account_id) : null }],
  `${advanceLabel(adv)} fikk beholde ${kr(amount)}`);
}

// In the purchase sheet: an open advance from the last week, offered for a new purchase
function advanceSuggestion() {
  if (!purchase || purchase.editing || purchase.payWith?.startsWith("adv:")) return null;
  const week = addDays(purchase.date || isoDate(new Date()), -7);
  const x = openAdvances().find(({ adv, rest }) => rest > 0 && adv.date >= week);
  if (!x) return null;
  return el("div", { class: "purchase-notice advance-notice" },
    el("p", { text: `Du ga ${advanceLabel(x.adv)} ${kr(x.adv.amount)} ${shortDate(x.adv.date)} til å handle for, og ${kr(x.rest)} er ikke ført på kjøp ennå. Er dette kjøpt for de pengene?` }),
    el("p", { class: "muted small", text: "Handlet du selv, med eget kort, gjør du ingenting her." }),
    el("button", { type: "button", class: "btn-ghost small-btn", text: `Ja, ${advanceLabel(x.adv)} handlet for dem`,
      onclick: () => { purchase.payWith = `adv:${x.adv.id}`; purchase.accountId = payWithAccount(purchase.payWith); renderPurchaseDialog(); } }));
}

if (typeof module !== "undefined") {
  module.exports = { advanceFigures, advanceForTx };
}
