// Purchases: everyday spending (food, household, ...) logged one purchase at a
// time, by hand or from a receipt (receipt.js). The purchases of an item in a
// month sum up to its actual amount (see Store.actualsFor).

// Monthly expense items, the base for what a purchase can go on
function monthlyExpenseItems() {
  return Store.items().filter((it) => it.kind === "expense" && !it.interval_days && !it.once_date
    && (it.frequency || 1) === 1 && !isHiddenPrivate(it) && !isArchived(it));
}

// Items purchases go on: those set to «Føres som: Forbruk» (food, household …).
// A receipt for a bill registers the bill's amount instead (see savePurchase).
function purchaseItems() {
  return monthlyExpenseItems().filter((it) => itemMode(it) === "spending");
}

// Food first (the usual purchase), then most used in the last 90 days, then variable items, then by name
function purchaseItemsRanked() {
  const counts = new Map();
  for (const p of Store.purchases({ after: addDays(isoDate(new Date()), -90) })) {
    counts.set(p.item_id, (counts.get(p.item_id) || 0) + 1);
  }
  const variable = (it) => (it.type === "variable" ? 0 : 1);
  const food = (it) => (isFoodItem(it) ? 0 : 1);
  return purchaseItems().sort((a, b) => food(a) - food(b) || (counts.get(b.id) || 0) - (counts.get(a.id) || 0)
    || variable(a) - variable(b) || a.name.localeCompare(b.name, "nb"));
}

// "Kiwi Majorstuen 123" -> "kiwi majorstuen": key for the learned store -> item rule
function storeKey(store) {
  return store.toLowerCase().replace(/[\d#*:/,.-]+/g, " ").replace(/\s+/g, " ").trim();
}
function learnedStoreItem(store) {
  const key = storeKey(store || "");
  if (!key) return null;
  const rule = Store.importRules().find((r) => r.id === `butikk:${key}`);
  return rule && monthlyExpenseItems().some((it) => it.id === rule.item_id) ? rule.item_id : null;
}

// The spending account this device's person uses, for new purchases
function defaultPurchaseAccount() {
  const accounts = spendingByAge();
  return (accounts.find((a) => a.person_id && a.person_id === me) || accounts.find((a) => !a.person_id) || accounts[0]).id;
}

const SUGGESTED_PURCHASE_ITEMS = [
  ["Mat og dagligvarer", "Mat", 8000],
  ["Husholdning", "Hjem", 800],
  ["Annet forbruk", "Forbruk", 1500],
];


// Food is the most common purchase. Without a food item the sheet offers
// one (4 000 kr a month per person, changed under Poster), but never adds
// it to the budget by itself.
const foodBudget = () => 4000 * Math.max(1, Store.people().length);
const hasFoodItem = () => Store.items().some((it) => it.kind === "expense" && isFoodItem(it) && !isArchived(it) && !isHiddenPrivate(it));

function createFoodItem() {
  const id = Store.saveItem({ kind: "expense", name: "Mat og dagligvarer", category: "Mat", subcategory: "", type: "variable",
    mode: "spending", frequency: 1, amount: foodBudget(), sort: 100 });
  // Parts without an item that are food go on it; so does a manual purchase
  // whose item wasn't picked by hand
  for (const p of purchase.parts) {
    if (!p.item_id && (!p.suggest || isFoodItem({ name: p.suggest.name, category: p.suggest.category }))) p.item_id = id;
  }
  if (purchase.source !== "receipt" && !purchase.touchedItem && purchase.parts.length === 1) purchase.parts[0].item_id = id;
  purchase.touchedItem = true;
  renderPurchaseDialog();
  render();
}

function missingFoodNotice() {
  if (hasFoodItem() || purchase.editing) return null;
  return el("div", { class: "purchase-notice" },
    el("p", { text: "Du har ingen post for mat og dagligvarer, det vanligste å føre kjøp på." }),
    el("button", { type: "button", class: "btn-primary small-btn", text: `Opprett «Mat og dagligvarer» (${kr(foodBudget())}/mnd)`, onclick: createFoodItem }),
    el("p", { class: "muted small", text: "Beløpet er et anslag og kan endres under Poster." }));
}

// Create the item Claude suggested and put the unassigned parts on it. A
// subscription or bill becomes a monthly item with this amount, paid with
// the card chosen; anything else an everyday item.
function createSuggestedItem(s) {
  readPurchaseHead();
  const same = (p) => !p.item_id && p.suggest?.name.toLowerCase() === s.name.toLowerCase();
  const amount = purchase.parts.filter(same).reduce((n, p) => n + (p.amount || 0), 0);
  const bill = purchase.receiptKind === "abonnement" || purchase.receiptKind === "regning";
  const cardId = payWithCard(purchase.payWith);
  const category = s.category || (purchase.receiptKind === "abonnement" ? "Abonnement" : "");
  // A subscription or bill: this amount each month. Everyday spending: a
  // first budget from this purchase (rounded up), to be adjusted under Poster.
  const id = Store.saveItem({ kind: "expense", name: s.name, category, subcategory: "", type: bill ? "fixed" : "variable",
    mode: bill ? "bill" : "spending",
    frequency: 1, amount: bill ? amount : isFoodItem({ name: s.name, category }) ? foodBudget() : Math.max(100, Math.ceil(amount / 100) * 100),
    review: isSubscriptionCategory(category) ? 1 : 0,
    // Paid with a card: the card's account comes along, as everywhere
    ...(bill && cardId ? { pay_method: "kort", card_id: cardId, account_id: Store.cards().find((c) => c.id === cardId)?.account_id || null } : {}) });
  purchase.parts.forEach((p) => { if (same(p)) p.item_id = id; });
  renderPurchaseDialog();
  render();
}

// A food item exists but can't take purchases (so none was made and food
// isn't offered): say which and why, instead of silently picking another item
function unusableFoodNotice(items) {
  if (items.some(isFoodItem) || purchase.editing) return null;
  const food = Store.items().find((it) => it.kind === "expense" && isFoodItem(it) && !isArchived(it) && !isHiddenPrivate(it));
  if (!food) return null;
  const why = food.interval_days ? (food.interval_days === 7 ? "den går hver uke" : "den går hver " + food.interval_days + ". dag")
    : food.once_date ? "den er en engangspost"
      : (food.frequency || 1) !== 1 ? `den går ${FREQ_LABEL[food.frequency] || "sjeldnere enn hver måned"}`
        : "den passer ikke for kjøp";
  return el("div", { class: "purchase-notice" },
    el("p", { text: `Matposten «${food.name}» kan ikke brukes til kjøp fordi ${why}. Kjøp føres på månedlige poster. Gjør den om til «hver måned» under Poster, så blir den valgt her.` }),
    el("button", { type: "button", class: "btn-ghost small-btn", text: `Åpne «${food.name}»`,
      onclick: () => { purchaseDialog.close(); openItemDialog(Store.item(food.id)); } }));
}

// ---- Paid with: a card or an account ----
// The select's value is "card:<id>" or "acc:<id>". A card's purchases go on
// the account the card draws from (none set = the spending account).

const PAY_WITH_KEY = "draupnir-pay-with";

function payWithAccount(value) {
  // Money given to someone who shops for you: the account it went from
  if (value?.startsWith("adv:")) {
    return Store.advances().find((a) => `adv:${a.id}` === value)?.account_id || defaultPurchaseAccount();
  }
  if (value?.startsWith("card:")) {
    const card = Store.cards().find((c) => c.id === value.slice(5));
    return card?.account_id ?? defaultPurchaseAccount();
  }
  return value?.startsWith("acc:") ? value.slice(4) : defaultPurchaseAccount();
}
function payWithCard(value) {
  return value?.startsWith("card:") ? value.slice(5) : null;
}
function defaultPayWith() {
  let last = null;
  try { last = localStorage.getItem(PAY_WITH_KEY); } catch { /* none */ }
  const valid = last && (last.startsWith("card:") ? Store.cards().some((c) => `card:${c.id}` === last)
    : shownAccounts().some((a) => `acc:${a.id}` === last));
  return valid ? last : `acc:${defaultPurchaseAccount()}`;
}

// ---- Dialog ----

const purchaseDialog = document.getElementById("purchaseDialog");
// { receiptId, date, store, accountId, parts: [{ id, item_id, amount, lines }],
//   source, image_path, photoUrl, status, touchedItem, editing }
let purchase = null;

function openPurchaseDialog(receiptId = null, defaults = {}) {
  if (receiptId) {
    const rows = Store.receipt(receiptId);
    if (!rows.length) return;
    purchase = {
      receiptId, date: rows[0].date, store: rows[0].store, accountId: rows[0].account_id ?? defaultPurchaseAccount(),
      payWith: rows[0].advance_id ? `adv:${rows[0].advance_id}` : rows[0].card_id ? `card:${rows[0].card_id}` : `acc:${rows[0].account_id ?? defaultPurchaseAccount()}`,
      parts: rows.map((r) => ({ id: r.id, item_id: r.item_id, amount: r.amount, lines: r.lines ? JSON.parse(r.lines) : [] })),
      source: rows[0].source, image_path: rows[0].image_path, touchedItem: true, editing: true,
    };
  } else {
    const first = defaults.itemId || purchaseItemsRanked()[0]?.id || "";
    purchase = {
      receiptId: crypto.randomUUID(), date: isoDate(new Date()), store: "", accountId: defaultPurchaseAccount(),
      // From an advance's card a moment ago (the camera may have been cancelled since)
      payWith: typeof advanceForNextPurchase !== "undefined" && advanceForNextPurchase && Date.now() - advanceForNextPurchase.at < 300000
        ? `adv:${advanceForNextPurchase.id}` : defaultPayWith(),
      parts: [{ item_id: first, amount: null, lines: [] }], source: "manual", image_path: null,
      touchedItem: !!defaults.itemId, editing: false, ...defaults.purchase,
    };
  }
  if (typeof advanceForNextPurchase !== "undefined") advanceForNextPurchase = null;
  renderPurchaseDialog();
  if (!purchaseDialog.open) purchaseDialog.showModal();
  // Not while a receipt is read, under the camera buttons, or with the missing-key
  // warning: the keyboard would cover them
  if (!["reading", "pick", "nokey"].includes(purchase.status)) {
    const amount = purchaseDialog.querySelector(".purchase-amount");
    if (amount && purchase.parts.length === 1 && !purchase.parts[0].amount) amount.focus();
  }
}

function purchaseTotal() {
  return purchase.parts.reduce((s, p) => s + (p.amount || 0), 0);
}

// Claude read a bill or a subscription (an eFaktura, AvtaleGiro): it belongs
// with the invoices, on its bill item and paid on its due date, not as a
// purchase. One tap hands the same file to the invoice reader (invoice.js).
function renderPurchaseInvoiceOffer() {
  const box = document.getElementById("pInvoice");
  if (!box) return;
  const bill = purchase.receiptKind === "regning" || purchase.receiptKind === "abonnement";
  if (purchase.editing || purchase.status !== "done" || !bill || !purchase.photoFile || typeof startInvoice !== "function") {
    box.replaceChildren();
    return;
  }
  const file = purchase.photoFile;
  box.replaceChildren(el("div", { class: "type-suggest purchase-invoice" },
    el("p", { class: "small", text: purchase.receiptKind === "regning"
      ? "Dette ser ut som en faktura. Betales den med eFaktura, AvtaleGiro eller giro, legg den inn som faktura: da havner den på regningen sin og forfallsdatoen, og betalingen fra banken kobles til den."
      : "Dette ser ut som et abonnement. Kommer det som eFaktura eller AvtaleGiro, legg det inn som faktura i stedet for som kjøp." }),
    el("button", { type: "button", class: "btn-primary small-btn", text: "Legg inn som faktura",
      onclick: () => {
        purchaseDialog.close(); // (drops a reading still under way, receipt.js)
        startInvoice(file);
      } })));
}

function renderPurchaseDialog() {
  const ranked = purchaseItemsRanked();
  const extra = monthlyExpenseItems().filter((it) => purchase.parts.some((p) => p.item_id === it.id) && !ranked.some((r) => r.id === it.id));
  const items = [...ranked, ...extra];
  const byId = new Map(items.map((it) => [it.id, it]));
  const single = purchase.parts.length === 1;

  document.getElementById("purchaseTitle").textContent = purchase.editing ? "Endre kjøp" : "Nytt kjøp";
  renderPurchaseInvoiceOffer();
  document.getElementById("pDelete").hidden = !purchase.editing;
  document.getElementById("pStore").value = purchase.store;
  document.getElementById("pDate").value = purchase.date;
  const accounts = spendingAccounts();
  const accSel = document.getElementById("pAccount");
  const cards = Store.cards();
  // Advances: open ones, the one already on this purchase, or a new one
  const advances = typeof openAdvances === "function" ? openAdvances().map((x) => x.adv) : [];
  const ownAdv = purchase.payWith?.startsWith("adv:") && Store.advances().find((a) => `adv:${a.id}` === purchase.payWith);
  if (ownAdv && !advances.some((a) => a.id === ownAdv.id)) advances.push(ownAdv);
  accSel.replaceChildren(
    ...(cards.length ? [el("optgroup", { label: "Kort" }, ...cards.map((c) => el("option", { value: `card:${c.id}`, text: cardLabel(c) })))] : []),
    el("optgroup", { label: "Konto" }, ...accounts.map((a) => el("option", { value: `acc:${a.id}`, text: accountLabel(a) }))),
    // Paid from a bill or savings account too (fuel from the car account)
    ...(() => {
      const others = shownAccounts().filter((a) => !accounts.some((x) => x.id === a.id));
      return others.length ? [el("optgroup", { label: others.some((a) => a.type === "credit") ? "Regnings-, spare- og kredittkortkontoer" : "Regnings- og sparekontoer" },
        ...others.map((a) => el("option", { value: `acc:${a.id}`, text: accountLabel(a) })))] : [];
    })(),
    ...(typeof openAdvances === "function" ? [el("optgroup", { label: "Penger gitt til noen" },
      ...advances.map((a) => el("option", { value: `adv:${a.id}`, text: `Pengene ${advanceLabel(a)} fikk (${kr(a.amount)})` })),
      el("option", { value: "adv:new", text: "Penger jeg ga noen til å handle …" }))] : []));
  // A card or account that's gone (deleted) still shows on an old purchase
  if (purchase.payWith && ![...accSel.options].some((o) => o.value === purchase.payWith)) {
    accSel.append(el("option", { value: purchase.payWith, text: "Slettet kort/konto" }));
  }
  accSel.value = purchase.payWith;
  // Always there: «Penger jeg ga noen til å handle» is chosen here
  document.getElementById("pAccountField").hidden = false;
  renderPurchaseAdvance();
  fillOptions("storeList", [...new Set(Store.purchases({ after: addDays(isoDate(new Date()), -365) })
    .filter((p) => !purchaseHidden(p)).map((p) => p.store).filter(Boolean))].slice(0, 40));

  const box = document.getElementById("pParts");
  if (!items.length) {
    box.replaceChildren(missingFoodNotice() || el("div", { class: "purchase-empty" },
      el("p", { text: "Kjøp føres på poster for forbruk (mat, husholdning …). Du har ingen ennå: velg «Føres som: Forbruk» på en post under Poster." })));
    document.getElementById("pSave").disabled = true;
    if (typeof renderReceiptPhoto === "function") renderReceiptPhoto();
    return;
  }
  // Every part needs an item before it can be saved
  document.getElementById("pSave").disabled = purchase.parts.some((p) => !p.item_id);
  // Lines without an item: one button per suggested new item
  const open = purchase.parts.filter((p) => !p.item_id);
  const suggestions = [...new Map(open.filter((p) => p.suggest && !(isFoodItem(p.suggest) && !hasFoodItem()))
    .map((p) => [p.suggest.name.toLowerCase(), p.suggest])).values()];
  const newItemNotice = open.length
    ? el("div", { class: "purchase-notice" },
      el("p", { text: `${open.flatMap((p) => p.lines?.length ? p.lines.map((l) => l.text) : [purchase.store || "Kjøpet"]).slice(0, 3).join(", ")}${open.reduce((n, p) => n + (p.lines?.length || 1), 0) > 3 ? " …" : ""}: ingen post passer${purchase.receiptKind === "abonnement" ? " for dette abonnementet" : ""}. ${suggestions.length ? "Lag en ny, eller velg en post." : "Velg en post."}` }),
      // One block per suggestion, saying which goods it is for, apart enough
      // not to look like one button
      el("div", { class: "suggest-list" }, ...suggestions.map((s) => {
        const goods = open.filter((p) => p.suggest?.name.toLowerCase() === s.name.toLowerCase())
          .flatMap((p) => p.lines?.length ? p.lines.map((l) => l.text) : []);
        return el("div", { class: "suggest-choice" },
          el("button", { type: "button", class: "btn-primary small-btn",
            text: `Opprett «${s.name}»${s.category ? ` (${s.category})` : ""}`, onclick: () => createSuggestedItem(s) }),
          goods.length ? el("div", { class: "muted small", text: `for ${goods.slice(0, 4).join(", ")}${goods.length > 4 ? ` og ${goods.length - 4} til` : ""}` }) : null);
      })))
    : null;
  const foodNotice = missingFoodNotice() || unusableFoodNotice(items);
  const advNotice = typeof advanceSuggestion === "function" ? advanceSuggestion() : null;

  const amountInput = (part, cls, label) => el("input", {
    type: "text", inputmode: "decimal", class: cls, autocomplete: "off", "aria-label": label,
    value: part.amount === null || part.amount === undefined ? "" : String(part.amount),
    placeholder: "0",
    oninput: (e) => {
      const v = parseAmount(e.target.value);
      part.amount = Number.isNaN(v) ? null : v;
      e.target.classList.toggle("invalid", Number.isNaN(v));
      updatePurchaseSum();
    },
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); savePurchase(); } },
  });
  const itemSelect = (part) => {
    const sel = el("select", { "aria-label": "Post",
      onchange: (e) => { part.item_id = e.target.value; purchase.touchedItem = true; renderPurchaseDialog(); } },
    ...(part.item_id ? [] : [el("option", { value: "", text: "Velg post …" })]),
    ...items.map((it) => el("option", { value: it.id, text: it.name })));
    if (part.item_id && !byId.has(part.item_id)) {
      const it = Store.item(part.item_id);
      sel.append(el("option", { value: part.item_id, text: it ? it.name : "Slettet post" }));
    }
    sel.value = part.item_id;
    return sel;
  };
  const linesList = (part) => part.lines?.length ? el("details", { class: "purchase-lines" },
    el("summary", { text: `${part.lines.length} ${part.lines.length === 1 ? "vare" : "varer"}` }),
    ...part.lines.map((line) => el("div", { class: "purchase-line" },
      el("span", { class: "name", text: line.text }),
      el("span", { class: "amt", text: lineKr(line.amount) }),
      el("div", { class: "line-selects" },
        typeof LINE_TAGS !== "undefined" ? tagSelect(line) : null,
        purchase.parts.length > 1 || items.length > 1 ? moveLineSelect(part, line, items) : null)))) : null;

  if (single) {
    const part = purchase.parts[0];
    const top = items.slice(0, 8);
    if (part.item_id && !top.some((it) => it.id === part.item_id) && byId.has(part.item_id)) top.push(byId.get(part.item_id));
    box.replaceChildren(...[newItemNotice, foodNotice, advNotice,
      el("div", { class: "purchase-big" },
        amountInput(part, "purchase-amount", "Beløp"),
        el("span", { class: "purchase-kr", text: "kr" })),
      el("div", { class: "chips purchase-chips", role: "radiogroup", "aria-label": "Post" },
        ...top.map((it) => el("button", {
          type: "button", role: "radio", class: `chip${it.id === part.item_id ? " active" : ""}`,
          "aria-checked": String(it.id === part.item_id), text: it.name,
          onclick: () => { part.item_id = it.id; purchase.touchedItem = true; renderPurchaseDialog(); },
        })),
        items.length > top.length ? itemSelectAsMore(part, items, top) : null),
      linesList(part)].filter(Boolean));
  } else {
    box.replaceChildren(...[newItemNotice, foodNotice, advNotice].filter(Boolean), ...purchase.parts.map((part, i) => el("div", { class: "purchase-part" },
      el("div", { class: "purchase-part-row" },
        itemSelect(part),
        amountInput(part, "amount-input", `Beløp ${i + 1}`),
        el("button", { type: "button", class: "icon-btn", "aria-label": "Fjern", text: "×",
          onclick: () => {
            const [removed] = purchase.parts.splice(i, 1);
            // Its lines go to the first remaining part, so the sum stays right
            if (removed.lines?.length) {
              purchase.parts[0].lines = [...(purchase.parts[0].lines || []), ...removed.lines];
              purchase.parts[0].amount = (purchase.parts[0].amount || 0) + (removed.amount || 0);
            }
            renderPurchaseDialog();
          } })),
      linesList(part))));
  }
  updatePurchaseSum();
  if (typeof renderReceiptPhoto === "function") renderReceiptPhoto();
}

// "Flere …" select after the chips, for items outside the top list
function itemSelectAsMore(part, items, top) {
  const rest = items.filter((it) => !top.includes(it));
  const sel = el("select", { class: "chip-more", "aria-label": "Andre poster",
    onchange: (e) => { if (e.target.value) { part.item_id = e.target.value; purchase.touchedItem = true; renderPurchaseDialog(); } } },
  el("option", { value: "", text: "Flere …" }), ...rest.map((it) => el("option", { value: it.id, text: it.name })));
  return sel;
}

// Move one receipt line to another item (a new part if needed)
function moveLineSelect(part, line, items) {
  const sel = el("select", { class: "line-move", "aria-label": `Post for ${line.text}`,
    onchange: (e) => {
      const to = e.target.value;
      if (to === part.item_id) return;
      part.lines = part.lines.filter((l) => l !== line);
      // Lines carry øre, parts whole kroner: move a rounded amount, so the sum stays the same
      const before = part.amount || 0;
      part.amount = Math.round(before - line.amount);
      let target = purchase.parts.find((p) => p.item_id === to);
      if (!target) { target = { item_id: to, amount: 0, lines: [] }; purchase.parts.push(target); }
      target.lines.push(line);
      target.amount = (target.amount || 0) + before - part.amount;
      purchase.parts = purchase.parts.filter((p) => p.lines.length || p.amount);
      learnLine(line.text, to);
      renderPurchaseDialog();
    } }, ...items.map((it) => el("option", { value: it.id, text: it.name })));
  sel.value = part.item_id;
  return sel;
}

// Receipt lines have øre: "24,90 kr"
const lineFormat = new Intl.NumberFormat("nb-NO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lineKr = (n) => (Number.isInteger(n) ? kr(n) : `${lineFormat.format(n)} kr`);

// Corrections are remembered when the purchase is saved
let learnedLines = new Map(); // normalised line text -> item id
let learnedTags = new Map(); // normalised line text -> tag ("" = ordinary)

// What the user set before: "merke:<line>" rules, "-" meaning no tag
function learnedTagRules() {
  return new Map(Store.importRules().filter((r) => r.id.startsWith("merke:"))
    .map((r) => [r.id.slice(6), r.item_id === "-" ? "" : r.item_id]));
}

function tagSelect(line) {
  const sel = el("select", { class: "line-tag", "aria-label": `Type vare for ${line.text}`,
    onchange: (e) => {
      line.tag = e.target.value;
      const key = lineKey(line.text);
      if (key) learnedTags.set(key, line.tag);
      sel.classList.toggle("tagged", !!line.tag);
    } },
  el("option", { value: "", text: "Vanlig" }),
  ...Object.entries(LINE_TAGS).map(([k, name]) => el("option", { value: k, text: name })));
  sel.value = line.tag || "";
  sel.classList.toggle("tagged", !!line.tag);
  return sel;
}
function lineKey(text) {
  // The original amount added to lines of receipts in another currency, «… ($20)», is not part of the name
  return text.replace(/\s*\((?:[$€£]|SEK |DKK )[\d\s.,\u00a0]+\)$/, "").toLowerCase().replace(/[\d%*#.,:/-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}
function learnLine(text, itemId) {
  const key = lineKey(text);
  if (key) learnedLines.set(key, itemId);
}

// «Penger jeg ga noen til å handle»: who, and how much they got
function renderPurchaseAdvance() {
  const box = document.getElementById("pAdvance");
  const isNew = purchase.payWith === "adv:new";
  box.hidden = !isNew;
  if (!isNew) { box.replaceChildren(); return; }
  purchase.newAdvance ||= { name: "", amount: null };
  const a = purchase.newAdvance;
  box.replaceChildren(
    el("label", { class: "field" }, el("span", { text: "Hvem handlet?" }),
      el("input", { type: "text", id: "pAdvName", placeholder: "For eksempel Sønnen", value: a.name, autocomplete: "off",
        oninput: (e) => { a.name = e.target.value; } })),
    el("label", { class: "field" }, el("span", { text: "Hvor mye fikk de?" }),
      el("input", { type: "text", id: "pAdvAmount", inputmode: "decimal", placeholder: "0", autocomplete: "off",
        value: a.amount === null ? "" : String(a.amount),
        oninput: (e) => { const v = parseAmount(e.target.value); a.amount = Number.isNaN(v) ? null : v; } })),
    el("p", { class: "muted small", text: "Bare kjøpet føres på posten. Resten står som penger ute til de er tilbake, og overføringen fra banken kjennes igjen." }));
}

function updatePurchaseSum() {
  const total = purchaseTotal();
  const multi = purchase.parts.length > 1;
  document.getElementById("pSum").textContent = multi ? `Sum ${kr(total)}` : "";
  const warn = document.getElementById("pWarn");
  warn.textContent = purchase.warning || "";
  warn.hidden = !purchase.warning;
  document.getElementById("pSave").textContent = total ? `Lagre ${kr(total)}` : "Lagre";
}

function readPurchaseHead() {
  purchase.store = document.getElementById("pStore").value.trim();
  purchase.date = document.getElementById("pDate").value || isoDate(new Date());
  purchase.payWith = document.getElementById("pAccount").value || purchase.payWith;
  purchase.accountId = payWithAccount(purchase.payWith);
}

function savePurchase() {
  readPurchaseHead();
  const parts = purchase.parts.filter((p) => p.amount);
  if (!parts.length) {
    purchaseDialog.querySelector(".purchase-amount, .purchase-part input")?.classList.add("invalid");
    purchaseDialog.querySelector(".purchase-amount, .purchase-part input")?.focus();
    return;
  }
  if (parts.some((p) => !p.item_id)) return;
  const total = parts.reduce((s, p) => s + p.amount, 0);
  // A new advance needs who and how much
  if (purchase.payWith === "adv:new") {
    const a = purchase.newAdvance || {};
    if (!a.name?.trim()) { document.getElementById("pAdvName")?.classList.add("invalid"); document.getElementById("pAdvName")?.focus(); return; }
    if (!(a.amount > 0)) { document.getElementById("pAdvAmount")?.classList.add("invalid"); document.getElementById("pAdvAmount")?.focus(); return; }
  }
  const label = `Kjøp${purchase.store ? ` hos ${purchase.store}` : ""} (${kr(total)})`;
  const cardId = payWithCard(purchase.payWith);
  const advanceId = purchase.payWith?.startsWith("adv:") ? purchase.payWith.slice(4) : null;
  // One spending account and no card: the item's own account (null), as
  // before; another kind of account is always kept
  const other = purchase.accountId && !spendingAccounts().some((a) => a.id === purchase.accountId);
  const accountId = spendingAccounts().length > 1 || cardId || other ? purchase.accountId : null;
  // An advance is for this once, not the next purchase
  if (!advanceId) { try { localStorage.setItem(PAY_WITH_KEY, purchase.payWith); } catch { /* next time */ } }
  // Spending items get purchases; a bill (e.g. a subscription's receipt) gets
  // its amount for the month instead, like typing it in
  const isBill = (p) => itemMode(Store.item(p.item_id) || {}) === "bill";
  const spend = parts.filter((p) => !isBill(p));
  const bills = parts.filter(isBill);
  let points = 0;
  // Already in from the bank: replaced, so it isn't counted twice
  // (Not when paid with an advance: the bank has only the money given)
  const fromBank = !purchase.editing && !advanceId && purchase.source !== "bank" ? matchingBankPurchase(total, purchase.date) : null;
  // A receipt for an advance's purchase typed in by hand replaces it
  const typedIn = !purchase.editing && advanceId && advanceId !== "new" && purchase.source === "receipt"
    ? advanceTypedPurchase(advanceId, total) : null;
  const advAccount = advanceId && advanceId !== "new" ? Store.advances().find((a) => a.id === advanceId)?.account_id : purchase.accountId;
  // A receipt replacing a private purchase from the bank stays private; an
  // advance from a private account is private like the account's purchases
  const privatePerson = fromBank ? Store.receipt(fromBank.id)[0]?.private_person || null
    : advanceId && advAccount && typeof bankPrivatePerson === "function" ? bankPrivatePerson(advAccount) : undefined;
  Store.batch(label, () => {
    if (fromBank) Store.deleteReceipt(fromBank.id, label);
    if (typedIn) Store.deleteReceipt(typedIn, label);
    const advance = advanceId === "new"
      ? Store.saveAdvance({ date: purchase.date, name: purchase.newAdvance.name, amount: purchase.newAdvance.amount,
        account_id: purchase.accountId || defaultPurchaseAccount() || null, person_id: me || null })
      : advanceId;
    if (spend.length) {
      Store.saveReceipt(purchase.receiptId, spend.map((p) => ({
        id: p.id, date: purchase.date, store: purchase.store, item_id: p.item_id, amount: p.amount,
        lines: p.lines?.length ? p.lines : null, source: purchase.source, image_path: purchase.image_path,
        account_id: advanceId ? advAccount || null : accountId, card_id: cardId, private_person: privatePerson,
        advance_id: advanceId ? advance : purchase.editing ? null : undefined,
      })), label);
    } else if (purchase.editing) {
      Store.deleteReceipt(purchase.receiptId, label);
    }
    const ym = purchase.date.slice(0, 7);
    for (const [itemId, ps] of groupBy(bills, (p) => p.item_id)) {
      Store.setActual(itemId, ym, ps.reduce((n, p) => n + p.amount, 0));
    }
    const key = storeKey(purchase.store);
    // Rules from a private purchase are the owner's (locked with theirs, seal.js)
    const rulePerson = privatePerson || parts.map((p) => Store.item(p.item_id)).find((it) => it?.private)?.person_id || null;
    // A receipt is placed line by line, so its store says little about the item
    if (key && parts.length === 1 && purchase.source !== "receipt") Store.setImportRule(`butikk:${key}`, parts[0].item_id, rulePerson);
    for (const p of parts.filter((x) => x.unassigned)) {
      for (const l of p.lines || []) { const k = lineKey(l.text); if (k && !learnedLines.has(k)) learnedLines.set(k, p.item_id); }
    }
    for (const [k, itemId] of learnedLines) Store.setImportRule(`vare:${k}`, itemId, rulePerson);
    for (const [k, tag] of learnedTags) Store.setImportRule(`merke:${k}`, tag || "-", rulePerson);
    if (!purchase.editing && typeof awardLogged === "function") points = awardLogged(purchase.receiptId, purchase.date);
  });
  learnedLines = new Map();
  learnedTags = new Map();
  const saved = purchase;
  purchase = null;
  purchaseDialog.close();
  if (typeof afterPurchaseSaved === "function") afterPurchaseSaved(saved);
  render();
  const nameList = (ps) => [...new Set(ps.map((p) => Store.itemName(p.item_id)))].join(", ");
  const what = [spend.length ? `på ${nameList(spend)}` : "", bills.length ? `som ${MONTH_NAMES[Number(saved.date.slice(5, 7)) - 1]}-beløpet for ${nameList(bills)}` : ""]
    .filter(Boolean).join(" og ");
  showToast(`Lagret: ${kr(total)} ${what}${fromBank ? " · erstattet kjøpet fra banken" : ""}${typedIn ? " · erstattet det du skrev inn" : ""}${typeof pointsText === "function" ? pointsText(points) : ""}`, () => undoSteps(1));
}

function deletePurchaseFromDialog() {
  const total = purchaseTotal();
  Store.deleteReceipt(purchase.receiptId, `Slettet kjøp${purchase.store ? ` hos ${purchase.store}` : ""} (${kr(total)})`);
  purchase = null;
  purchaseDialog.close();
  render();
  showToast("Kjøpet er slettet", () => undoSteps(1));
}

function initPurchases() {
  document.getElementById("spendPeriodSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || (b.dataset.value === "week") === (spendingPeriod() === "week")) return;
    Store.setSetting("weekly_budget", b.dataset.value === "week" ? true : null);
    render();
  });
  document.getElementById("fabManual").addEventListener("click", () => openPurchaseDialog());
  document.getElementById("pForm").addEventListener("submit", (e) => { e.preventDefault(); savePurchase(); });
  document.getElementById("pCancel").addEventListener("click", () => { purchase = null; learnedLines = new Map(); learnedTags = new Map(); purchaseDialog.close(); });
  document.getElementById("pDelete").addEventListener("click", deletePurchaseFromDialog);
  document.getElementById("pAddPart").addEventListener("click", () => {
    const used = new Set(purchase.parts.map((p) => p.item_id));
    const next = purchaseItemsRanked().find((it) => !used.has(it.id));
    purchase.parts.push({ item_id: next ? next.id : purchase.parts[0].item_id, amount: null, lines: [] });
    purchase.touchedItem = true;
    renderPurchaseDialog();
    purchaseDialog.querySelectorAll(".purchase-part input").item(purchase.parts.length - 1)?.focus();
  });
  // Keep the state current, so a re-render never loses what was typed
  document.getElementById("pStore").addEventListener("input", (e) => { purchase.store = e.target.value; });
  document.getElementById("pDate").addEventListener("change", (e) => { purchase.date = e.target.value || isoDate(new Date()); });
  document.getElementById("pAccount").addEventListener("change", (e) => {
    purchase.payWith = e.target.value;
    purchase.accountId = payWithAccount(purchase.payWith);
    renderPurchaseAdvance();
  });
  // A known store picks its usual item, unless an item was chosen by hand
  document.getElementById("pStore").addEventListener("change", (e) => {
    purchase.store = e.target.value.trim();
    const learned = learnedStoreItem(purchase.store);
    if (learned && !purchase.touchedItem && purchase.parts.length === 1 && purchase.parts[0].item_id !== learned) {
      purchase.parts[0].item_id = learned;
      // "change" fires as the focus leaves; redraw once it has landed and keep it there
      setTimeout(() => {
        const a = document.activeElement;
        const sel = a?.classList.contains("purchase-amount") ? ".purchase-amount" : a?.id ? `#${a.id}` : null;
        renderPurchaseDialog();
        if (sel) purchaseDialog.querySelector(sel)?.focus();
      }, 0);
    }
  });
  purchaseDialog.addEventListener("close", () => { if (pendingRender) render(); });
}

// ---- Month view: purchases of an item ----

const purchasesOpen = new Set(); // item ids whose purchase list is unfolded in Måned

function purchaseRowExtras(it, acts) {
  const info = acts.purchases?.get(it.id);
  if (!info) return null;
  const all = Store.purchases({ ym: viewYm, itemId: it.id });
  const list = all.filter((p) => !isHiddenPurchase(p));
  // Someone else's private bank purchases: one line per person, the sum only
  const hidden = [...groupBy(all.filter(isHiddenPurchase), (p) => p.private_person)].map(([person, ps]) =>
    el("div", { class: "purchase-row is-private" },
      el("span", { class: "due-day", text: "" }),
      el("span", { class: "name", text: `Privat – ${personName(person)} (${ps.length} kjøp)` }),
      el("span", { class: "amt", text: kr(ps.reduce((s, p) => s + p.amount, 0)) })));
  const open = purchasesOpen.has(it.id);
  return el("details", { class: "month-purchases", open: open || null,
    ontoggle: (e) => { if (e.target.open) purchasesOpen.add(it.id); else purchasesOpen.delete(it.id); } },
  el("summary", { "data-nav": `purchases:${it.id}`, text: `${info.count} ${info.count === 1 ? "kjøp" : "kjøp"}` }),
  ...list.map((p) => el("button", { type: "button", class: "purchase-row", "data-nav": `purchase:${p.id}`,
    onclick: () => openPurchaseDialog(p.receipt_id) },
  el("span", { class: "due-day", text: `${Number(p.date.slice(8))}.` }),
  el("span", { class: "name", text: cardText(p.store) || (p.source === "bank" ? "Fra banken" : "Kjøp") }),
  p.image_path ? el("span", { class: "receipt-flag", title: "Kvittering lagret", text: "kvittering" }) : null,
  el("span", { class: "amt", text: kr(p.amount) }))),
  ...hidden,
  el("button", { type: "button", class: "btn-ghost small-btn", text: "+ Nytt kjøp",
    onclick: () => openPurchaseDialog(null, { itemId: it.id }) }));
}

// ---- Overview: spending so far this month ----

// This week's share of what's left of the month's budget: the budget left on
// Monday is spread over the days from Monday to the end of the month. A week
// that runs into the next month stops at the last day.
function weekFigures(it, budget, ym) {
  const today = isoDate(new Date());
  const monthStart = `${ym}-01`;
  const monthEnd = `${ym}-${String(daysInMonth(ym)).padStart(2, "0")}`;
  const weekStart = addDays(today, -((new Date(`${today}T12:00:00`).getDay() + 6) % 7));
  const from = weekStart < monthStart ? monthStart : weekStart;
  const to = addDays(weekStart, 6) > monthEnd ? monthEnd : addDays(weekStart, 6);
  const rows = Store.purchases({ ym, itemId: it.id });
  const before = rows.filter((p) => p.date < from).reduce((s, p) => s + p.amount, 0);
  const used = rows.filter((p) => p.date >= from).reduce((s, p) => s + p.amount, 0);
  const share = Math.round((Math.max(0, budget - before) * (daysBetween(from, to) + 1)) / (daysBetween(from, monthEnd) + 1));
  return { budget: share, used, left: share - used, daysLeft: daysBetween(today, to) + 1 };
}

function spendingPeriod() {
  return Store.setting("weekly_budget") ? "week" : "month";
}

function renderSpending(acts) {
  const card = document.getElementById("spendingCard");
  const recent = new Set(Store.purchases({ after: addDays(isoDate(new Date()), -90) }).map((p) => p.item_id));
  const everyday = new Set(purchaseItems().map((it) => it.id));
  const items = monthItems(viewYm).filter((it) => !it.synthetic && everyday.has(it.id)
    && (acts.purchases.has(it.id) || (recent.has(it.id) && it.type === "variable")));
  card.hidden = !items.length;
  if (!items.length) return;
  const isNow = viewYm === todayYm();
  const week = isNow && spendingPeriod() === "week";
  const seg = document.getElementById("spendPeriodSeg");
  seg.hidden = !isNow;
  for (const b of seg.querySelectorAll("button")) {
    const on = b.dataset.value === (week ? "week" : "month");
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", String(on));
  }
  document.getElementById("spendingTitle").textContent = week ? "Forbruk denne uka" : "Forbruk denne måneden";
  const daysLeft = isNow ? daysInMonth(viewYm) - new Date().getDate() + 1 : 0;
  const rows = items.map((it) => {
    const usedMonth = acts.purchases.get(it.id)?.sum || 0;
    const budgetMonth = monthly(it, viewYm);
    const f = week ? weekFigures(it, budgetMonth, viewYm)
      : { budget: budgetMonth, used: usedMonth, left: budgetMonth - usedMonth, daysLeft };
    const pct = f.budget ? Math.min(100, Math.round((f.used / f.budget) * 100)) : 100;
    const perDay = isNow && f.daysLeft > 1 && f.left > 0 ? ` · ≈ ${kr(Math.floor(f.left / f.daysLeft))} per dag` : "";
    const sub = f.left >= 0
      ? `igjen ${kr(f.left)}${week ? " denne uka" : ""}${perDay}`
      : `${kr(-f.left)} over ${week ? "ukas andel" : "budsjett"}`;
    return el("div", { class: `spend-row${f.left < 0 ? " over" : ""}`, "data-nav": `spend:${it.id}` },
      el("div", { class: "spend-top" },
        el("span", { class: "name", text: it.name }),
        el("span", { class: "amt", text: `${kr(f.used)} av ${kr(f.budget)}` })),
      el("div", { class: "bar" }, el("span", { style: `width:${pct}%` })),
      el("div", { class: "spend-sub", text: sub }),
      week ? el("div", { class: "spend-sub spend-month", text: `brukt ${kr(usedMonth)} av ${kr(budgetMonth)} i ${MONTH_NAMES[Number(viewYm.slice(5)) - 1]}` }) : null);
  });
  document.getElementById("spendingList").replaceChildren(...rows);
}

// Purchases from a spending account after a moment (for "Igjen til neste utbetaling")
function purchasesSince(accountId, date, at) {
  const items = new Map(Store.items().map((it) => [it.id, it]));
  return Store.purchases({ after: addDays(date, -1) }).filter((p) => {
    if (p.date === date && !(at && p.updated_at > at)) return false;
    const it = items.get(p.item_id);
    const acc = p.account_id ?? (it ? accountOf(it) : "");
    return acc === accountId;
  });
}

// Bank import: the logged purchase (receipt) this card payment most likely is:
// same total (±1 kr) within 3 days. `used` holds receipts already matched.
// The other way round: a receipt logged after the bank import. A purchase
// from the bank with the same total, booked from 3 days before to 4 days
// after the receipt's date (the bank is often a day or two behind), is the
// same purchase: the receipt takes its place. The closest date wins.
function matchingBankPurchase(total, date) {
  const receipts = new Map();
  const hidden = hiddenItemIds();
  for (const p of Store.purchases({ after: addDays(date, -4) })) {
    // Someone else's private purchase is never taken by this person's receipt
    if (p.source !== "bank" || p.date > addDays(date, 4) || purchaseHidden(p, hidden)) continue;
    const r = receipts.get(p.receipt_id) || { id: p.receipt_id, sum: 0, date: p.date, store: p.store };
    r.sum += p.amount;
    receipts.set(p.receipt_id, r);
  }
  return [...receipts.values()].filter((r) => Math.abs(r.sum - total) <= 1)
    .sort((a, b) => Math.abs(daysBetween(date, a.date)) - Math.abs(daysBetween(date, b.date)))[0] || null;
}

// An advance's purchase typed in by hand (no lines), about `total`: a receipt replaces it
function advanceTypedPurchase(advanceId, total) {
  const receipts = new Map();
  for (const p of Store.purchases().filter((x) => x.advance_id === advanceId && x.source === "manual" && !x.lines)) {
    receipts.set(p.receipt_id, (receipts.get(p.receipt_id) || 0) + p.amount);
  }
  return [...receipts].find(([, sum]) => Math.abs(sum - total) <= 1)?.[0] || null;
}

function matchingPurchase(tx, used = new Set()) {
  if (tx.amount >= 0) return null;
  const receipts = new Map();
  const hidden = hiddenItemIds();
  for (const p of Store.purchases({ after: addDays(tx.date, -4) })) {
    // A purchase paid with an advance isn't in the bank: the money given is
    if (p.date > addDays(tx.date, 3) || p.source === "bank" || p.advance_id || purchaseHidden(p, hidden)) continue;
    const r = receipts.get(p.receipt_id) || { id: p.receipt_id, sum: 0, store: p.store, date: p.date };
    r.sum += p.amount;
    receipts.set(p.receipt_id, r);
  }
  return [...receipts.values()].find((r) => !used.has(r.id) && Math.abs(r.sum + tx.amount) <= 1) || null;
}
