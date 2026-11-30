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
  const need = spendingNeed(account, f.today, f.until);
  const buffer = saveBuffer();
  const amount = Math.max(0, Math.floor((f.left - need - buffer) / 100) * 100);
  let handled = null;
  try { handled = JSON.parse(localStorage.getItem(SUGGEST_DISMISS_KEY) || "{}")[account.id]; } catch { /* none */ }
  if (handled && handled.at === f.balance.at) return { account, state: handled.state, amount: handled.amount, f };
  return { account, state: amount >= 100 ? "ready" : "none", amount, need, buffer, f };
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
    const sum = `${kr(s.f.left)} igjen til ${s.f.next ? shortDate(s.f.until) : "om en måned"} − ${kr(s.need)} til forbruk − ${kr(s.buffer)} buffer`;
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
  renderGoals();
}
