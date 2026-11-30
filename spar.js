// The «Spar» tab: savings suggestion and goals (more comes later: points,
// rewards, month close, finding money).

// ---- Savings suggestion ----
// What can safely go to savings now from a spending account: what's left until
// payday, minus what everyday spending still needs until then, minus a buffer.
// Only with a fresh balance; an old one would give a wrong number.

const SUGGEST_DISMISS_KEY = "draupnir-suggest-done"; // account id -> balance.at it was handled for
const BALANCE_FRESH_DAYS = 3;

function saveBuffer() {
  return Store.setting("save_buffer") ?? 500;
}

// Purchase-style items (no due date) on the account: what's left of their
// budget, spread per day, for the days until `until`
function spendingNeed(account, today, until) {
  const items = purchaseItems().filter((it) => it.type === "variable" && accountOf(it) === account.id && !it.due_day);
  let need = 0;
  for (let ym = today.slice(0, 7); ym <= addDays(until, -1).slice(0, 7); ym = shiftYm(ym, 1)) {
    const acts = Store.actualsFor(ym);
    const monthStart = `${ym}-01`;
    const monthEnd = `${ym}-${String(daysInMonth(ym)).padStart(2, "0")}`;
    const from = today > monthStart ? today : monthStart;
    const to = addDays(until, -1) < monthEnd ? addDays(until, -1) : monthEnd;
    const days = daysBetween(from, to) + 1;
    const daysLeft = daysBetween(from, monthEnd) + 1;
    for (const it of items.filter((x) => activeIn(x, ym))) {
      const used = ym === today.slice(0, 7) ? (acts.purchases.get(it.id)?.sum ?? 0) : 0;
      need += (Math.max(0, monthly(it, ym) - used) * days) / daysLeft;
    }
  }
  return Math.round(need);
}

function suggestionFor(account) {
  const f = paydayFigures(account);
  if (!f.balance) return { account, state: "nobalance" };
  if (daysBetween(f.balance.date, f.today) > BALANCE_FRESH_DAYS) return { account, state: "stale", f };
  const micro = microNeed(account.id, f.today, f.until);
  const need = spendingNeed(account, f.today, f.until) + micro;
  const buffer = saveBuffer();
  const amount = Math.max(0, Math.floor((f.left - need - buffer) / 100) * 100);
  let handled = null;
  try { handled = JSON.parse(localStorage.getItem(SUGGEST_DISMISS_KEY) || "{}")[account.id]; } catch { /* none */ }
  if (handled && handled.at === f.balance.at) return { account, state: handled.state, amount: handled.amount, f };
  return { account, state: amount >= 100 ? "ready" : "none", amount, need, micro, buffer, f };
}

function markSuggestion(account, at, state, amount = 0) {
  try {
    const all = JSON.parse(localStorage.getItem(SUGGEST_DISMISS_KEY) || "{}");
    if (state) all[account.id] = { at, state, amount };
    else delete all[account.id];
    localStorage.setItem(SUGGEST_DISMISS_KEY, JSON.stringify(all));
  } catch { /* only this session */ }
}

// Split an amount on the goals: those behind their deadline get what they
// need this month first, then each its monthly amount, the rest to the first
// goal with room. Never more than a goal lacks.
function splitOnGoals(amount, goals) {
  const open = goals.filter((g) => g.target > g.saved);
  const out = new Map(open.map((g) => [g.id, 0]));
  const room = (g) => g.target - g.saved - out.get(g.id);
  let left = amount;
  const give = (g, want) => {
    const n = Math.max(0, Math.min(want, room(g), left));
    out.set(g.id, out.get(g.id) + n);
    left -= n;
  };
  const needNow = (g) => {
    if (!g.deadline) return 0;
    return Math.ceil((g.target - g.saved) / Math.max(1, monthDiff(todayYm(), g.deadline)));
  };
  for (const g of open.filter((x) => goalStatus(x).behind)) give(g, needNow(g));
  for (const g of open) give(g, g.monthly);
  for (const g of open) give(g, left);
  return open.filter((g) => out.get(g.id) > 0).map((g) => ({ goal: g, amount: out.get(g.id) }));
}

function setAside(s, parts) {
  const total = parts.reduce((n, p) => n + p.amount, 0);
  const label = `Satt av ${kr(total)}`;
  Store.batch(label, () => {
    for (const p of parts) Store.depositGoal(p.goal, p.amount, label);
  });
  markSuggestion(s.account, s.f.balance.at, "done", total);
  showToast(`${label} – husk å overføre i nettbanken`, () => {
    markSuggestion(s.account, s.f.balance.at, null);
    undoSteps(1);
  });
  render();
}

function renderSuggestions() {
  const accounts = spendingAccounts().filter(accountVisible);
  const goals = Store.goals().filter(goalVisible);
  const many = accounts.length > 1;
  const rows = accounts.map((a) => {
    const s = suggestionFor(a);
    const name = many ? el("div", { class: "suggest-account", text: a.name }) : null;
    const toBalance = (text) => el("button", { type: "button", class: "btn-ghost small-btn", text,
      onclick: () => { setTab("overview"); const i = document.getElementById(`balance-${a.id || "default"}`); i?.scrollIntoView({ block: "center" }); i?.focus(); } });
    if (s.state === "nobalance" || s.state === "stale") {
      return el("div", { class: "suggest" }, name,
        el("p", { class: "muted", text: s.state === "stale"
          ? `Saldoen er ${daysBetween(s.f.balance.date, s.f.today)} dager gammel. Oppdater den, så regner appen ut hva du trygt kan sette av.`
          : "Skriv inn saldoen på Oversikt, så regner appen ut hva du trygt kan sette av." }),
        toBalance("Oppdater saldo"));
    }
    if (s.state === "done") {
      return el("div", { class: "suggest" }, name,
        el("p", { class: "suggest-done", text: `Satt av ${kr(s.amount)}. Oppdater saldoen når du har overført, så kommer et nytt forslag.` }));
    }
    if (s.state === "later") {
      return el("div", { class: "suggest" }, name,
        el("p", { class: "muted", text: "Forslaget er skjult til neste gang du oppdaterer saldoen." }),
        el("button", { type: "button", class: "btn-ghost small-btn", text: "Vis likevel",
          onclick: () => { markSuggestion(a, s.f.balance.at, null); render(); } }));
    }
    const sum = `${kr(s.f.left)} igjen til ${s.f.next ? shortDate(s.f.until) : "om en måned"} − ${kr(s.need - s.micro)} til forbruk${s.micro ? ` − ${kr(s.micro)} mikrospar` : ""} − ${kr(s.buffer)} buffer`;
    if (s.state === "none") {
      return el("div", { class: "suggest" }, name,
        el("p", { class: "suggest-big muted", text: "Ingen spareforslag akkurat nå" }),
        el("p", { class: "muted small", text: `Pengene trengs fram til neste utbetaling. ${sum}.` }));
    }
    const parts = splitOnGoals(s.amount, goals);
    const spread = parts.reduce((n, p) => n + p.amount, 0);
    return el("div", { class: "suggest" }, name,
      el("p", { class: "suggest-big" }, "Du kan trygt sette av ", el("strong", { text: kr(s.amount) }), " nå"),
      el("p", { class: "muted small", text: sum }),
      parts.length
        ? el("ul", { class: "suggest-parts" }, ...parts.map((p) => el("li", {},
          el("span", { text: p.goal.name }), el("strong", { text: kr(p.amount) }))))
        : el("p", { class: "muted small", text: goals.length ? "Alle sparemålene er nådd." : "Lag et sparemål for å sette pengene av til noe." }),
      spread < s.amount && parts.length ? el("p", { class: "muted small", text: `${kr(s.amount - spread)} får ikke plass i målene.` }) : null,
      el("div", { class: "suggest-actions" },
        parts.length
          ? el("button", { type: "button", class: "btn-primary", text: `Sett av ${kr(spread)}`, onclick: () => setAside(s, parts) })
          : el("button", { type: "button", class: "btn-primary", text: "+ Nytt sparemål", onclick: () => openGoalDialog(null) }),
        el("button", { type: "button", class: "btn-ghost", text: "Ikke nå",
          onclick: () => { markSuggestion(a, s.f.balance.at, "later"); render(); } })));
  });
  const buffer = el("input", { type: "text", inputmode: "numeric", class: "amount-input buffer-input", id: "saveBuffer",
    value: String(saveBuffer()), "aria-label": "Buffer",
    onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
    onchange: (e) => {
      const n = parseAmount(e.target.value);
      if (n === null || Number.isNaN(n) || n < 0) { e.target.classList.add("invalid"); return; }
      Store.setSetting("save_buffer", n, "Buffer for spareforslag");
      rerenderKeepingFocus();
    } });
  document.getElementById("suggestList").replaceChildren(...rows,
    el("div", { class: "buffer-row" }, el("label", { for: "saveBuffer", text: "Buffer som alltid blir stående" }), buffer, el("span", { class: "muted", text: "kr" })));
}

// ---- Micro-saving ----
// Banks such as SpareBank 1 move a small sum (e.g. 5 kr) to a savings account
// for every card purchase, up to a cap per day. A card purchase here is a
// logged purchase (one per receipt) from the account the card draws from.

function microSettings() {
  if (!featureOn("micro")) return null;
  const m = Store.setting("microsave");
  return m && m.per > 0 ? m : null;
}

function microAccount(m) {
  return m.account_id ?? defaultPurchaseAccount();
}

// [{ date, count, amount }] for purchases, capped per day
function microByDay(purchases, m) {
  const days = new Map();
  for (const p of purchases) {
    if (!days.has(p.date)) days.set(p.date, new Set());
    days.get(p.date).add(p.receipt_id);
  }
  return [...days].map(([date, set]) => ({ date, count: set.size, amount: Math.min(set.size * m.per, m.max || Infinity) }));
}

// Purchases on the card's account from `from` to `to` (inclusive)
function microPurchases(m, from, to) {
  const items = new Map(Store.items().map((it) => [it.id, it]));
  const acc = microAccount(m);
  return Store.purchases({ after: addDays(from, -1) }).filter((p) => {
    if (p.date > to) return false;
    const it = items.get(p.item_id);
    return (p.account_id ?? (it ? accountOf(it) : "")) === acc;
  });
}

function microBetween(m, from, to) {
  const days = microByDay(microPurchases(m, from, to), m);
  return { count: days.reduce((n, d) => n + d.count, 0), amount: days.reduce((n, d) => n + d.amount, 0) };
}

// Used by paydayFigures: what micro-saving took for these purchases
function microSaveFor(accountId, purchases) {
  const m = microSettings();
  if (!m || microAccount(m) !== accountId) return 0;
  return microByDay(purchases, m).reduce((n, d) => n + d.amount, 0);
}

// Expected micro-saving for the coming days, from the last four weeks' pace
function microNeed(accountId, today, until) {
  const m = microSettings();
  if (!m || microAccount(m) !== accountId) return 0;
  const recent = microBetween(m, addDays(today, -28), addDays(today, -1)).count / 28;
  return Math.round(Math.min(recent * m.per, m.max || Infinity) * Math.max(0, daysBetween(today, until)));
}

// A bank transaction that is the micro-saving transfer itself
function isMicroSaveTx(tx) {
  if (tx.amount >= 0) return false;
  const to = microSettings()?.to?.trim();
  return /mikrospar/i.test(tx.text) || (!!to && tx.text.toLowerCase().includes(to.toLowerCase()));
}

let microEditing = false;

function renderMicro() {
  const m = microSettings();
  const box = document.getElementById("microBox");
  const today = isoDate(new Date());
  if (!m || microEditing) {
    box.replaceChildren(m || microEditing ? microForm(m) : el("div", {},
      el("p", { class: "muted small", text: "Har du mikrosparing i banken, for eksempel 5 kr til en sparekonto hver gang du bruker kortet? Legg det inn, så regner appen med det i saldoen og spareforslaget." }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Sett opp mikrosparing",
        onclick: () => { microEditing = true; renderMicro(); } })));
    return;
  }
  const month = microBetween(m, `${today.slice(0, 7)}-01`, today);
  const year = microBetween(m, `${today.slice(0, 4)}-01-01`, today);
  const goal = m.goal_id ? Store.goals().find((g) => g.id === m.goal_id) : null;
  const unrecorded = goal ? microBetween(m, addDays(m.recorded_through || m.since || today, 1), today) : null;
  const to = m.to || "sparekontoen";
  box.replaceChildren(...[
    el("p", { class: "micro-big" }, el("strong", { text: kr(month.amount) }), ` til ${to} i ${MONTH_NAMES[Number(today.slice(5, 7)) - 1]}`),
    el("p", { class: "muted small", text: `${month.count} kortkjøp · ${kr(m.per)} per kjøp, maks ${kr(m.max)} per dag · ${kr(year.amount)} hittil i år` }),
    goal && unrecorded.amount > 0
      ? el("div", { class: "micro-record" },
        el("span", { text: `${kr(unrecorded.amount)} er ikke ført på «${goal.name}»` }),
        el("button", { type: "button", class: "btn-primary small-btn", text: "Før inn",
          onclick: () => {
            const label = `Mikrospar ${kr(unrecorded.amount)} på «${goal.name}»`;
            Store.batch(label, () => {
              Store.depositGoal(goal, unrecorded.amount, label);
              Store.setSetting("microsave", { ...m, recorded_through: today }, label);
            });
            showToast(label, () => { undoSteps(1); });
            render();
          } }))
      : goal ? el("p", { class: "muted small", text: `Alt er ført på «${goal.name}».` }) : null,
    el("p", { class: "muted small", text: "Regnet ut fra kjøpene du fører. Saldoen og spareforslaget tar det med." }),
    el("button", { type: "button", class: "btn-ghost small-btn", text: "Endre", onclick: () => { microEditing = true; renderMicro(); } })].filter(Boolean));
}

function microForm(m) {
  const v = m || { per: 5, max: 200, to: "SMÅSPARING" };
  const field = (label, input) => el("div", { class: "field" }, el("label", { for: input.id, text: label }), input);
  const num = (id, value) => el("input", { type: "text", inputmode: "numeric", id, value: String(value ?? "") });
  const accounts = spendingAccounts();
  const account = el("select", { id: "microAccount" }, ...accounts.map((a) => el("option", { value: a.id, text: a.name })));
  account.value = v.account_id ?? defaultPurchaseAccount();
  const goal = el("select", { id: "microGoal" }, el("option", { value: "", text: "Ingen" }),
    ...Store.goals().map((g) => el("option", { value: g.id, text: g.name })));
  goal.value = v.goal_id || "";
  return el("form", { class: "micro-form", onsubmit: (e) => {
    e.preventDefault();
    const per = parseAmount(document.getElementById("microPer").value);
    const max = parseAmount(document.getElementById("microMax").value);
    if (!(per > 0) || Number.isNaN(max)) { document.getElementById("microPer").classList.add("invalid"); return; }
    const today = isoDate(new Date());
    Store.setSetting("microsave", { ...v, per, max: max || 0, to: document.getElementById("microTo").value.trim(),
      account_id: account.value, goal_id: goal.value || null,
      since: v.since || today, recorded_through: goal.value && goal.value !== v.goal_id ? today : (v.recorded_through || null) },
    m ? "Endret mikrosparing" : "Mikrosparing");
    microEditing = false;
    render();
  } },
  el("div", { class: "row" }, field("Per kortkjøp (kr)", num("microPer", v.per)), field("Maks per dag (kr)", num("microMax", v.max))),
  field("Til konto", el("input", { type: "text", id: "microTo", value: v.to || "", placeholder: "SMÅSPARING" })),
  accounts.length > 1 ? field("Kortet trekker fra", account) : null,
  field("Før på sparemål (valgfritt)", goal),
  el("div", { class: "suggest-actions" },
    el("button", { type: "submit", class: "btn-primary small-btn", text: "Lagre" }),
    el("button", { type: "button", class: "btn-ghost small-btn", text: "Avbryt", onclick: () => { microEditing = false; renderMicro(); } }),
    m ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Slå av",
      onclick: () => { Store.setSetting("microsave", null, "Slo av mikrosparing"); microEditing = false; render(); } }) : null));
}

// Latest deposits in the goal dialog
function renderGoalDeposits(goal) {
  const box = document.getElementById("goalDeposits");
  const list = goal ? Store.events({ kind: "deposit", ref: goal.id }).slice(0, 6) : [];
  box.hidden = !list.length;
  box.replaceChildren(el("div", { class: "goal-deposits-title", text: "Siste innskudd" }),
    ...list.map((e) => el("div", { class: "goal-deposit" },
      el("span", { text: shortDate(e.date) }), el("span", { text: kr(e.amount) }))));
}


// ---- Features that can be turned off (Oppsett → Funksjoner) ----

const FEATURES = [
  ["suggest", "Spareforslag", "Hva du trygt kan sette av, ut fra saldoen."],
  ["micro", "Mikrosparing", "Små beløp til sparing for hvert kortkjøp."],
];

function featureOn(key) {
  return Store.setting("features")?.[key] !== false;
}

function renderFeatureSettings() {
  const box = document.getElementById("featureList");
  if (!box) return;
  const current = Store.setting("features") || {};
  box.replaceChildren(...FEATURES.map(([key, name, hint]) => el("label", { class: "feature-row" },
    el("input", { type: "checkbox", checked: current[key] !== false || null, "data-feature": key,
      onchange: (e) => {
        Store.setSetting("features", { ...(Store.setting("features") || {}), [key]: e.target.checked }, `${e.target.checked ? "Slo på" : "Slo av"} ${name.toLowerCase()}`);
        render();
      } }),
    el("span", {}, el("span", { class: "feature-name", text: name }), el("span", { class: "muted small feature-hint", text: hint })))));
}


function renderSpar() {
  document.getElementById("suggestCard").hidden = !featureOn("suggest");
  if (featureOn("suggest")) renderSuggestions();
  document.getElementById("microCard").hidden = !featureOn("micro");
  if (featureOn("micro")) renderMicro();
  renderGoals();
}
