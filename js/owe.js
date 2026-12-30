// Who owes whom. A shared expense paid from one person's own account (or a
// card on it) is split between everyone by the household's key (setting
// owe_split: equally, by income, or fixed percentages); the others owe the
// payer their share. A personal expense paid from someone else's account is owed in
// full. Paid from a shared account: nobody owes anything.
// Purchases count one by one; bills by the month's entered amount. Settling up
// is an event (kind 'settle', ref '<from person>><to person>').

// Only accounts that are actually set count: an item without one could have
// been paid by anyone, so it isn't guessed
function itemAccount(item) {
  return item.account_id && Store.accounts().some((a) => a.id === item.account_id) ? item.account_id : null;
}

// The account a purchase was paid from: its own, its card's, else the item's
function purchaseAccount(p, item) {
  if (p.account_id) return p.account_id;
  const card = p.card_id && Store.cards().find((c) => c.id === p.card_id);
  return card?.account_id || itemAccount(item);
}

function personOfAccount(id) {
  return Store.accounts().find((a) => a.id === id)?.person_id || null;
}

// The first month anything was entered, when no start month is set
function firstDataYm() {
  const first = queryAll(Store.db, `SELECT MIN(ym) AS ym FROM (SELECT ym FROM actuals WHERE deleted = 0
    UNION ALL SELECT ym FROM transactions WHERE deleted = 0 UNION ALL SELECT ym FROM invoices WHERE deleted = 0)`)[0]?.ym;
  return first || null;
}

// Every expense since the start month that someone paid for others:
// { date, what, amount, payer, owner (null = shared), item }.
// unknown: shared expenses whose account isn't known (left out)
function oweEntries() {
  const from = startYm() || "0000-00";
  const today = todayYm();
  const items = new Map(Store.items().filter((it) => it.kind === "expense").map((it) => [it.id, it]));
  // item:ym -> the month's amount that isn't purchases: typed in, from invoices or
  // from the bank (amounts.js), and the payments of weekly items
  const entered = new Map();
  for (let ym = from === "0000-00" ? firstDataYm() : from; ym && ym <= today; ym = shiftYm(ym, 1)) {
    const acts = Store.actualsFor(ym);
    for (const id of acts.source.keys()) if (items.has(id)) entered.set(`${id}:${ym}`, acts.get(id));
    for (const [id, days] of acts.payments) {
      if (!items.has(id)) continue;
      const sum = [...days.values()].reduce((s, v) => s + (v || 0), 0);
      entered.set(`${id}:${ym}`, (entered.get(`${id}:${ym}`) || 0) + sum);
    }
  }
  const bought = new Set();
  const out = [];
  out.unknown = 0;
  // hidden: whose private it is, when the others mustn't see what it was
  const add = (date, what, amount, accountId, item, hidden = null) => {
    if (!accountId) {
      if (!item.person_id && amount) out.unknown++;
      return;
    }
    const payer = personOfAccount(accountId);
    const owner = item.person_id || null;
    if (!payer || !amount || payer === owner) return;
    out.push({ date, what, amount, payer, owner, item, hidden });
  };
  for (const p of Store.purchases({ after: `${from}-00` })) {
    const item = items.get(p.item_id);
    if (!item || p.ym > today) continue;
    bought.add(`${p.item_id}:${p.ym}`);
    // A bill's entered amount is what was paid; purchases on it don't add to it
    if (itemMode(item) === "bill" && entered.has(`${p.item_id}:${p.ym}`)) continue;
    const hidden = isHiddenPurchase(p) ? p.private_person : isHiddenPrivate(item) ? item.person_id : null;
    add(p.date, hidden ? `Privat – ${personName(hidden)}` : (typeof cardText === "function" ? cardText(p.store) : p.store) || item.name, p.amount, purchaseAccount(p, item), item, hidden);
  }
  for (const [key, amount] of entered) {
    const [itemId, ym] = key.split(":");
    const item = items.get(itemId);
    if (!item) continue;
    if (itemMode(item) !== "bill" && bought.has(key)) continue;
    const day = String(Math.min(item.due_day || 1, 28)).padStart(2, "0");
    const hidden = isHiddenPrivate(item) ? item.person_id : null;
    add(`${ym}-${day}`, hidden ? `Privat – ${personName(hidden)}` : item.name, amount, itemAccount(item), item, hidden);
  }
  const sorted = out.sort((a, b) => b.date.localeCompare(a.date));
  sorted.unknown = out.unknown;
  return sorted;
}

// How shared expenses are split: setting owe_split = { mode, pct }.
// equal; income: each person's income items this month (person_id), as a
// share of all of them; custom: pct { person: percent }
const OWE_MODES = [["equal", "Likt"], ["income", "Etter inntekt"], ["custom", "Egen fordeling"]];
function oweSplit() {
  const v = Store.setting("owe_split");
  return { mode: OWE_MODES.some(([m]) => m === v?.mode) ? v.mode : "equal", pct: v?.pct || {} };
}

// person -> share (0..1, summing to 1), and why when it fell back to equal
function oweShares() {
  const people = Store.people().map((p) => p.id);
  const split = oweSplit();
  const equal = new Map(people.map((id) => [id, 1 / (people.length || 1)]));
  let weights = null;
  let fallback = null;
  if (split.mode === "income") {
    const ym = todayYm();
    weights = new Map(people.map((id) => [id, Store.items()
      .filter((it) => it.kind === "income" && it.person_id === id)
      .reduce((sum, it) => sum + Math.max(0, monthly(it, ym)), 0)]));
    if (people.some((id) => !weights.get(id))) {
      fallback = "Deles likt til alle har en inntekt med seg som eier under Poster.";
      weights = null;
    }
  } else if (split.mode === "custom") {
    weights = new Map(people.map((id) => [id, Math.max(0, Number(split.pct[id]) || 0)]));
    if (![...weights.values()].some((w) => w > 0)) {
      fallback = "Deles likt til prosentene er fylt inn.";
      weights = null;
    }
  }
  if (!weights) return { shares: equal, mode: split.mode, fallback };
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  return { shares: new Map(people.map((id) => [id, weights.get(id) / total])), mode: split.mode, fallback };
}

// "Kari 62 % · Ola 38 %"
function oweSharesText(shares) {
  return Store.people().map((p) => `${p.name} ${Math.round((shares.get(p.id) || 0) * 100)} %`).join(" · ");
}

// Net debts between each pair: [{ from, to, amount }], amount > 0
function oweBalances() {
  const people = Store.people().map((p) => p.id);
  const { shares } = oweShares();
  const owe = new Map(); // "a>b" -> kr a owes b
  const bump = (a, b, kr) => owe.set(`${a}>${b}`, (owe.get(`${a}>${b}`) || 0) + kr);
  for (const e of oweEntries()) {
    if (e.owner) bump(e.owner, e.payer, e.amount);
    else for (const q of people) if (q !== e.payer) bump(q, e.payer, e.amount * (shares.get(q) || 0));
  }
  for (const s of Store.events({ kind: "settle" })) {
    const [a, b] = (s.ref || "").split(">");
    if (a && b) bump(a, b, -s.amount);
  }
  const out = [];
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const [a, b] = [people[i], people[j]];
      const net = (owe.get(`${a}>${b}`) || 0) - (owe.get(`${b}>${a}`) || 0);
      if (Math.round(net) > 0) out.push({ from: a, to: b, amount: Math.round(net) });
      else if (Math.round(net) < 0) out.push({ from: b, to: a, amount: -Math.round(net) });
    }
  }
  return out;
}

function settleUp(b) {
  const text = prompt(`Hvor mye har ${personName(b.from)} betalt ${personName(b.to)}?`, String(b.amount));
  if (text === null) return;
  const amount = parseAmount(text);
  if (!Number.isFinite(amount) || amount <= 0) return;
  const label = `Oppgjør: ${personName(b.from)} betalte ${personName(b.to)} ${kr(amount)}`;
  Store.batch(label, () => Store.addEvent({ kind: "settle", ref: `${b.from}>${b.to}`, amount }, label));
  render();
  showToast(amount >= b.amount ? `${label} · dere er skuls` : label, () => undoSteps(1));
}

function renderOwe() {
  const card = document.getElementById("oweCard");
  const people = Store.people();
  card.hidden = !featureOn("owe") || people.length < 2;
  if (card.hidden) return;
  const box = document.getElementById("oweBox");
  if (!Store.accounts().some((a) => a.person_id)) {
    box.replaceChildren(el("p", { class: "muted small",
      text: "Sett hvem som eier kontoene under Oppsett → Kontoer. Da ser appen hvem som har betalt for hva." }));
    return;
  }
  const split = oweShares();
  const balances = oweBalances();
  const entries = oweEntries();
  const settles = Store.events({ kind: "settle" });
  const lines = balances.length
    ? balances.map((b) => el("div", { class: "owe-line" },
      el("span", { class: "owe-text" },
        el("strong", { text: personName(b.from) }), " skylder ", el("strong", { text: personName(b.to) }), " ",
        el("strong", { class: "owe-amount", text: kr(b.amount) })),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Gjør opp", onclick: () => settleUp(b) })))
    : [el("p", { class: "owe-even", text: entries.length ? "Dere er skuls." : "Ingen felles utgifter betalt fra egne kontoer ennå." })];
  // What it comes from: the latest expenses and settlements
  const share = (e) => (e.owner ? `${personName(e.owner)} sin` : split.mode === "equal" || split.fallback ? `delt på ${people.length}` : "delt etter nøkkel");
  // Someone else's private: one row per person, month, payer and share, the sum only
  const open = entries.filter((e) => !e.hidden);
  const merged = [...groupBy(entries.filter((e) => e.hidden), (e) => `${e.hidden}|${e.date.slice(0, 7)}|${e.payer}|${e.owner || ""}`).values()]
    .map((list) => ({ ...list[0], date: list.map((e) => e.date).sort().at(-1), amount: list.reduce((s, e) => s + e.amount, 0), month: true }));
  const rows = [
    ...[...open, ...merged].map((e) => ({ date: e.date, node: el("div", { class: "owe-row" },
      el("span", { class: "muted", text: e.month ? monthShort(e.date.slice(0, 7)) : shortDate(e.date) }),
      el("span", { class: "owe-what", text: `${e.what} · ${share(e)}` }),
      el("span", { text: `${personName(e.payer)} betalte ${kr(e.amount)}` })) })),
    ...settles.map((s) => {
      const [a, b] = s.ref.split(">");
      return { date: s.date, node: el("div", { class: "owe-row owe-settle" },
        el("span", { class: "muted", text: shortDate(s.date) }),
        el("span", { class: "owe-what", text: "Oppgjør" }),
        el("span", { text: `${personName(a)} betalte ${personName(b)} ${kr(s.amount)}` })) };
    }),
  ].sort((x, y) => y.date.localeCompare(x.date)).slice(0, 15).map((r) => r.node);
  // (replaceChildren writes a null as the text «null»)
  box.replaceChildren(...[oweSplitBox(split), ...lines,
    rows.length ? el("details", { class: "owe-details" },
      el("summary", { text: "Hva det kommer av" }),
      ...rows,
      el("p", { class: "muted small", text: "Felles utgifter betalt fra én persons egen konto eller kort deles etter fordelingen øverst. Betalt fra en felleskonto teller ikke." })) : null,
    entries.unknown ? el("p", { class: "muted small", text: `${entries.unknown} felles beløp uten konto er ikke med. Velg konto på posten (eller «Betalt med» på kjøpet), så telles de.` }) : null].filter(Boolean));
}

// «Felles deles»: equally, by income or fixed percentages. Changing it counts
// again everything since the start month
function oweSplitBox(split) {
  const people = Store.people();
  const save = (value, label) => { Store.setSetting("owe_split", value, label); render(); };
  const current = oweSplit();
  const pctInput = (p) => el("label", { class: "owe-pct" },
    el("span", { text: p.name }),
    el("input", { type: "number", inputmode: "numeric", min: "0", max: "100", step: "1", value: current.pct[p.id] ?? "",
      "aria-label": `Andel for ${p.name} i prosent`,
      onchange: (e) => save({ ...current, pct: { ...current.pct, [p.id]: Number(e.target.value) || 0 } }, `Fordeling: ${p.name}`) }),
    el("span", { class: "muted", text: "%" }));
  return el("div", { class: "owe-split" },
    el("label", { class: "owe-split-head" },
      el("span", { text: "Felles deles" }),
      el("select", { onchange: (e) => save({ ...current, mode: e.target.value }, "Fordeling av felles utgifter") },
        ...OWE_MODES.map(([m, label]) => el("option", { value: m, selected: m === current.mode || null, text: label })))),
    current.mode === "custom" ? el("div", { class: "owe-pcts" }, ...people.map(pctInput)) : null,
    el("p", { class: "muted small", text: split.fallback || (current.mode === "income"
      ? `${oweSharesText(split.shares)}, etter inntektene denne måneden.`
      : oweSharesText(split.shares)) }));
}
