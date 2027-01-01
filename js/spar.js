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
  let points = 0;
  Store.batch(label, () => {
    for (const p of parts) points += depositToGoal(p.goal, p.amount, label);
  });
  markSuggestion(s.account, s.f.balance.at, "done", total);
  showToast(`${label} – husk å overføre i nettbanken${pointsText(points)}`, () => {
    markSuggestion(s.account, s.f.balance.at, null);
    undoSteps(1);
  });
  render();
}

function renderSuggestions() {
  // Only accounts in use (balance, bills or income on them), like the payday card
  const all = spendingAccounts().filter(accountVisible);
  const inUse = all.filter((a) => { const f = paydayFigures(a); return f.balance || f.bills.length || f.next; });
  const accounts = inUse.length ? inUse : all.slice(0, 1);
  const goals = Store.goals().filter(goalVisible);
  const many = accounts.length > 1;
  const rows = accounts.map((a) => {
    const s = suggestionFor(a);
    const name = many ? el("div", { class: "suggest-account", text: a.name }) : null;
    const toBalance = (text) => el("button", { type: "button", class: "btn-ghost small-btn", text,
      onclick: () => {
        paydayAccountsOpen.add(a.id);
        setTab("overview");
        const i = document.getElementById(`balance-${a.id || "default"}`);
        i?.scrollIntoView({ block: "center" }); i?.focus();
      } });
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
  const to = Store.setting("microsave")?.to?.trim();
  return /mikrospar|sm[åa]spar/i.test(tx.text) || (!!to && tx.text.toLowerCase().includes(to.toLowerCase()));
}

// What the bank's micro-saving looks like in a statement: the amount per card
// purchase is the greatest common divisor of the transfers (one transfer per
// purchase, or one per day), the largest day hints at the daily cap.
function detectMicroSave(txs) {
  const amounts = txs.map((t) => Math.round(-t.amount)).filter((a) => a > 0);
  if (amounts.length < 3) return null;
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  let per = amounts.reduce(gcd);
  if (per < 2) { // odd amounts: the most common one
    const counts = new Map();
    for (const a of amounts) counts.set(a, (counts.get(a) || 0) + 1);
    per = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  }
  const byDay = new Map();
  for (const t of txs) byDay.set(t.date, (byDay.get(t.date) || 0) - Math.round(t.amount));
  const days = [...byDay.values()];
  const maxDay = Math.max(...days);
  // A cap shows as the same top amount on several days
  const capped = days.filter((d) => d === maxDay).length >= 2 && maxDay > per;
  return { per, count: txs.length, total: amounts.reduce((n, a) => n + a, 0), maxDay, capped };
}

// Note at the top of the bank import when the statement has micro-saving
let microJustSet = false; // the note offers undo (a toast would sit behind the dialog)

function microImportNote(rows) {
  const found = detectMicroSave(rows.map((r) => r.tx));
  if (!found) return null;
  const m = Store.setting("microsave");
  const on = m && m.per > 0 && featureOn("micro");
  const capText = found.capped ? `taket ser ut til å være ${kr(found.maxDay)} per dag` : `høyeste dag ${kr(found.maxDay)}`;
  const text = `Mikrosparing i utskriften: ${kr(found.per)} per kortkjøp (${found.count} overføringer, ${kr(found.total)} i alt, ${capText}).`;
  const max = found.capped ? found.maxDay : (m?.max || 200);
  if (on && m.per === found.per && (!found.capped || m.max === found.maxDay)) {
    return el("div", { class: "import-micro" },
      el("p", { class: "muted small", text: `${text} ${microJustSet ? "Mikrosparingen er satt opp." : "Det stemmer med oppsettet."}` }),
      microJustSet ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Angre",
        onclick: () => { microJustSet = false; undoSteps(1); renderBankImport(); } }) : null);
  }
  const apply = () => {
    const today = isoDate(new Date());
    const label = "Mikrosparing fra kontoutskriften";
    Store.batch(label, () => {
      if (!featureOn("micro")) Store.setSetting("features", { ...(Store.setting("features") || {}), micro: true }, label);
      Store.setSetting("microsave", { to: "SMÅSPARING", since: today, ...(m || {}), per: found.per, max }, label);
    });
    microJustSet = true;
    renderBankImport();
  };
  return el("div", { class: "import-micro" },
    el("p", { class: "small", text: on
      ? `${text} Appen regner med ${kr(m.per)} per kjøp og maks ${kr(m.max)} per dag.`
      : `${text}${found.capped ? "" : " Taket per dag synes ikke i utskriften, så appen bruker 200 kr til du endrer det under Spar."}` }),
    el("button", { type: "button", class: "btn-primary small-btn", text: on ? "Oppdater oppsettet" : "Sett opp mikrosparing", onclick: apply }));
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
            let points = 0;
            Store.batch(label, () => {
              points = depositToGoal(goal, unrecorded.amount, label);
              Store.setSetting("microsave", { ...m, recorded_through: today }, label);
            });
            showToast(label + pointsText(points), () => { undoSteps(1); });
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
  const account = el("select", { id: "microAccount" }, ...accounts.map((a) => el("option", { value: a.id, text: accountLabel(a) })));
  account.value = v.account_id ?? defaultPurchaseAccount();
  const goal = el("select", { id: "microGoal" }, el("option", { value: "", text: "Ingen" }),
    ...Store.goals().map((g) => el("option", { value: g.id, text: g.name })));
  goal.value = v.goal_id || "";
  // «Til konto»: one of the savings accounts when there are any, else free text
  const savings = savingsAccounts();
  const toInput = savings.length
    ? el("select", { id: "microTo" }, ...savings.map((a) => el("option", { value: a.id, text: a.name })))
    : el("input", { type: "text", id: "microTo", value: v.to || "", placeholder: "SMÅSPARING" });
  if (savings.length) {
    toInput.value = savings.find((a) => a.id === v.to_account_id)?.id
      || savings.find((a) => a.name.toLowerCase() === (v.to || "").toLowerCase())?.id || savings[0].id;
  }
  return el("form", { class: "micro-form", onsubmit: (e) => {
    e.preventDefault();
    const per = parseAmount(document.getElementById("microPer").value);
    const max = parseAmount(document.getElementById("microMax").value);
    if (!(per > 0) || Number.isNaN(max)) { document.getElementById("microPer").classList.add("invalid"); return; }
    const today = isoDate(new Date());
    const toAccount = savings.find((a) => a.id === toInput.value);
    Store.setSetting("microsave", { ...v, per, max: max || 0, to: toAccount ? toAccount.name : toInput.value.trim(),
      to_account_id: toAccount ? toAccount.id : null,
      account_id: account.value, goal_id: goal.value || null,
      since: v.since || today, recorded_through: goal.value && goal.value !== v.goal_id ? today : (v.recorded_through || null) },
    m ? "Endret mikrosparing" : "Mikrosparing");
    microEditing = false;
    render();
  } },
  el("div", { class: "row" }, field("Per kortkjøp (kr)", num("microPer", v.per)), field("Maks per dag (kr)", num("microMax", v.max))),
  field("Til konto", toInput),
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
  ["points", "Poeng, rekker og merker", "Poeng for å føre, holde budsjettet og spare."],
  ["prizes", "Premier", "Egne belønninger du løser inn med poeng."],
  ["celebrate", "Feiringer", "Konfetti når du når noe."],
  ["monthclose", "Månedsavslutning", "En kort sjekkliste i starten av måneden."],
  ["findmoney", "Finn penger", "Abonnementer, prisøkninger og poster over budsjett."],
  ["treats", "Kos og småkjøp", "Hva som går til godteri, snacks, brus og lignende, fra kvitteringene."],
  ["paydaylist", "Sjekkliste på lønningsdagen", "Overføringene til regningskontoer og sparemål når lønna er kommet."],
  ["transfers", "Overfør fra sjekklisten", "Knappen «Overfør» i sjekklisten sender overføringen mellom dine egne SpareBank 1-kontoer, etter at du har bekreftet. Slått av er sjekklisten bare til å hake av."],
  ["billcover", "Dekker regningskontoen?", "Saldo på regningskontoene, og varsel når den ikke rekker til trekkene før neste lønning."],
  ["unusual", "Uvanlige trekk", "Regninger langt over det vanlige, og samme trekk to ganger – i bankimporten og på Måned."],
  ["savingsbalance", "Saldo på sparekontoer", "Hva som står på sparekontoene, og hvor mye som hører til sparemålene."],
  ["loans", "Lån og gjeld", "Restgjeld, rente og nedbetalingsplan, og hva det gir å betale ekstra."],
  ["worth", "Formue over tid", "Sparekontoer og eiendeler minus gjeld, med en kurve måned for måned."],
  ["goalpace", "Sparemål i takt med fristen", "Mål med frist får beløpet som trengs per måned, regnet ut på nytt hver måned."],
  ["importremind", "Påminnelse om bankimport", "Når det er over ti dager siden sist, eller lønna er kommet etter siste import."],
  ["bankfeed", "Bankkobling", "Saldo og transaksjoner hentes automatisk fra SpareBank 1 og Revolut når appen åpnes."],
  ["fx", "Valuta", "Poster i dollar, euro og andre valutaer regnes om med dagens kurs fra Norges Bank."],
  ["trends", "Trend per kategori", "Hva hver kategori har kostet måned for måned det siste året, med snitt og retning."],
  ["owe", "Hvem skylder hvem", "Når en felles utgift er betalt fra én persons egen konto: hvem som skylder hvem, og oppgjør."],
  ["onboarding", "Kom i gang", "Velkomstkort når appen er tom, og tilbud om omvisning."],
  ["getright", "Få tallene på plass", "En liste på Oversikt til startmåned, inntekt, saldo og usikre beløp er på plass."],
  ["autosuggest", "Forslag fra navn og bankimport", "Kontotype ut fra navnet, og mer fra bankimporten. Ingenting endres før du sier ja."],
  ["treatlimit", "Grense for kos", "En grense per måned for kos og småkjøp, med poeng når du holder deg under."],
];
const FEATURES_OFF_BY_DEFAULT = new Set(["treatlimit"]);

function featureOn(key) {
  if (key === "prizes" && !featureOn("points")) return false;
  if (key === "treatlimit" && !featureOn("treats")) return false;
  if (key === "transfers" && !featureOn("paydaylist")) return false;
  const v = Store.setting("features")?.[key];
  return v === undefined ? !FEATURES_OFF_BY_DEFAULT.has(key) : v !== false;
}

function renderFeatureSettings() {
  const box = document.getElementById("featureList");
  if (!box) return;
  box.replaceChildren(...[...FEATURES].sort((a, b) => a[1].localeCompare(b[1], "nb")).map(([key, name, hint]) => el("label", { class: "feature-row" },
    el("input", { type: "checkbox", checked: featureOn(key) || null, "data-feature": key,
      onchange: (e) => {
        Store.setSetting("features", { ...(Store.setting("features") || {}), [key]: e.target.checked }, `${e.target.checked ? "Slo på" : "Slo av"} ${name.toLowerCase()}`);
        render();
      } }),
    el("span", {}, el("span", { class: "feature-name", text: name }), el("span", { class: "muted small feature-hint", text: hint })))));
}

// ---- Points ----

const POINTS = { logged: 2, loggedPerDay: 10, budget: 10, close: 25, deposit: 5, goal: 50, treats: 15 };

function pointsToday(kind, ref = null) {
  return Store.events({ kind, ref }).filter((e) => e.date === isoDate(new Date())).reduce((n, e) => n + e.points, 0);
}

// A purchase logged within two days of buying: 2 points, at most 10 a day.
// Once per purchase (the id is fixed), so editing it again gives nothing.
function awardLogged(receiptId, date) {
  if (Store.event(`logged:${receiptId}`)) return 0;
  const today = isoDate(new Date());
  const fresh = daysBetween(date, today) <= 2 && date <= today;
  const points = fresh ? Math.max(0, Math.min(POINTS.logged, POINTS.loggedPerDay - pointsToday("logged"))) : 0;
  Store.addEvent({ id: `logged:${receiptId}`, kind: "logged", ref: receiptId, points });
  return featureOn("points") ? points : 0;
}

// A deposit with its points (once a day per goal), and the goal-reached bonus
function depositToGoal(goal, amount, label) {
  let points = 0;
  let reached = false;
  Store.batch(label, () => {
    const p = pointsToday("deposit", goal.id) > 0 || amount <= 0 ? 0 : POINTS.deposit;
    Store.depositGoal(goal, amount, label, { points: p });
    points += p;
    if (goal.saved < goal.target && goal.saved + amount >= goal.target && Store.addEvent({ id: `goal:${goal.id}`, kind: "goal", ref: goal.id, points: POINTS.goal })) {
      points += POINTS.goal;
      reached = true;
    }
  });
  if (reached) celebrate(`Sparemålet «${goal.name}» er nådd!`);
  return featureOn("points") ? points : 0;
}

function pointsText(points) {
  return points > 0 ? ` · +${points} poeng` : "";
}

// ---- Streak: weeks in a row with something done ----
// Every fourth active week earns a pass (at most two). A pass covers an empty
// week, so one busy week doesn't break the streak. This week counts once
// something is done; until then it doesn't break anything.

function weekOf(iso) {
  return addDays(iso, -((new Date(`${iso}T12:00:00`).getDay() + 6) % 7));
}

function activityWeeks() {
  const weeks = new Set();
  for (const e of Store.events()) if (e.kind !== "claim") weeks.add(weekOf(e.date));
  for (const p of Store.purchases()) weeks.add(weekOf(isoDate(new Date(p.updated_at))));
  for (const r of queryAll(Store.db, "SELECT updated_at FROM actuals WHERE deleted = 0")) weeks.add(weekOf(isoDate(new Date(r.updated_at))));
  return weeks;
}

function streak() {
  const weeks = activityWeeks();
  const now = weekOf(isoDate(new Date()));
  if (!weeks.size) return { weeks: 0, passes: 0, best: 0 };
  let w = [...weeks].sort()[0];
  let run = 0; let active = 0; let passes = 0; let best = 0;
  for (; w <= now; w = addDays(w, 7)) {
    if (weeks.has(w)) {
      run++; active++;
      if (active % 4 === 0) passes = Math.min(2, passes + 1);
    } else if (w === now) {
      break; // this week isn't over
    } else if (passes > 0) {
      passes--;
    } else {
      run = 0; active = 0;
    }
    best = Math.max(best, run);
  }
  return { weeks: run, passes, best };
}

// ---- Badges (worked out, not stored) ----

function badgeList() {
  const purchases = new Set(Store.purchases().filter((p) => p.source !== "bank").map((p) => p.receipt_id)).size;
  const receipts = new Set(Store.purchases().filter((p) => p.source === "receipt").map((p) => p.receipt_id)).size;
  const s = streak();
  const closes = Store.events({ kind: "close" }).map((e) => e.ref).sort();
  let closeRun = 0; let bestCloseRun = 0;
  closes.forEach((ym, i) => { closeRun = i && shiftYm(closes[i - 1], 1) === ym ? closeRun + 1 : 1; bestCloseRun = Math.max(bestCloseRun, closeRun); });
  const saved = Store.events({ kind: "deposit" }).reduce((n, e) => n + e.amount, 0);
  const budgetByItem = groupBy(Store.events({ kind: "budget" }), (e) => e.ref);
  let budgetRun = 0;
  for (const [, list] of budgetByItem) {
    const yms = list.map((e) => e.id.split(":")[1]).sort();
    let run = 0;
    yms.forEach((ym, i) => { run = i && shiftYm(yms[i - 1], 1) === ym ? run + 1 : 1; budgetRun = Math.max(budgetRun, run); });
  }
  return [
    ["receipt1", "Første kvittering", "Les en kvittering med kameraet", receipts >= 1],
    ["logged10", "10 kjøp ført", `${Math.min(purchases, 10)} av 10`, purchases >= 10],
    ["logged50", "50 kjøp ført", `${Math.min(purchases, 50)} av 50`, purchases >= 50],
    ["logged100", "100 kjøp ført", `${Math.min(purchases, 100)} av 100`, purchases >= 100],
    ["streak4", "4 uker på rad", `${Math.min(s.best, 4)} av 4 uker`, s.best >= 4],
    ["streak12", "12 uker på rad", `${Math.min(s.best, 12)} av 12 uker`, s.best >= 12],
    ["streak26", "Et halvt år på rad", `${Math.min(s.best, 26)} av 26 uker`, s.best >= 26],
    ["close1", "Første månedsavslutning", "Avslutt en måned", closes.length >= 1],
    ["close3", "3 avslutninger på rad", `${Math.min(bestCloseRun, 3)} av 3`, bestCloseRun >= 3],
    ["goal1", "Første sparemål nådd", "Nå et sparemål", Store.events({ kind: "goal" }).length >= 1],
    ["saved10k", "10 000 kr spart", `${kr(Math.min(saved, 10000))} av 10 000 kr`, saved >= 10000],
    ["budget3", "Holdt budsjettet 3 mnd på rad", "Samme post tre måneder", budgetRun >= 3],
  ].map(([id, name, hint, done]) => ({ id, name, hint, done }));
}

const BADGES_SEEN_KEY = "draupnir-badges-seen";

// After every render: new badges get a celebration. The first time, what's
// already earned is taken as seen.
function checkMilestones() {
  if (!featureOn("points")) return;
  awardOldBudgets();
  const earned = badgeList().filter((b) => b.done).map((b) => b.id);
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(BADGES_SEEN_KEY)); } catch { /* none */ }
  const fresh = seen ? earned.filter((id) => !seen.includes(id)) : [];
  if (!seen || fresh.length) {
    try { localStorage.setItem(BADGES_SEEN_KEY, JSON.stringify(earned)); } catch { /* next time */ }
  }
  if (fresh.length) {
    const names = badgeList().filter((b) => fresh.includes(b.id)).map((b) => b.name);
    celebrate(`Nytt merke: ${names.join(", ")}`);
  }
}

// ---- Celebration ----

function celebrate(message) {
  showToast(`🎉 ${message}`);
  if (!featureOn("celebrate") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = el("canvas", { class: "confetti", "aria-hidden": "true" });
  document.body.append(canvas);
  const w = canvas.width = innerWidth;
  const h = canvas.height = innerHeight;
  const ctx = canvas.getContext("2d");
  const colors = ["#e0306c", "#13a593", "#7a4fd9", "#e8641c", "#3d6ce0", "#e0a400"];
  const bits = Array.from({ length: 90 }, () => ({
    x: w / 2 + (Math.random() - 0.5) * 80, y: h * 0.6, vx: (Math.random() - 0.5) * 9, vy: -8 - Math.random() * 9,
    r: Math.random() * Math.PI, c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  const step = (t) => {
    const age = t - start;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.max(0, 1 - age / 1400);
    for (const b of bits) {
      b.x += b.vx; b.y += b.vy; b.vy += 0.35; b.r += 0.2;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r); ctx.fillStyle = b.c; ctx.fillRect(-4, -2, 8, 4); ctx.restore();
    }
    if (age < 1400) requestAnimationFrame(step); else canvas.remove();
  };
  requestAnimationFrame(step);
}

// ---- Points card ----

function renderPoints() {
  const card = document.getElementById("pointsCard");
  card.hidden = !featureOn("points");
  if (card.hidden) return;
  const s = streak();
  const badges = badgeList();
  const next = badges.find((b) => !b.done);
  document.getElementById("pointsBox").replaceChildren(
    el("div", { class: "points-stats" },
      el("div", { class: "points-stat" }, el("strong", { text: String(Store.points()) }), el("span", { text: "poeng" })),
      el("div", { class: "points-stat" }, el("strong", { text: `${s.weeks}` }), el("span", { text: s.weeks === 1 ? "uke på rad" : "uker på rad" })),
      el("div", { class: "points-stat" }, el("strong", { text: `${s.passes}` }), el("span", { text: s.passes === 1 ? "frikort" : "frikort" }))),
    el("p", { class: "muted small", text: s.weeks
      ? `Før noe hver uke for å holde rekka. Et frikort dekker en uke uten føring${s.best > s.weeks ? ` · rekord ${s.best} uker` : ""}.`
      : "Før et kjøp, en kvittering eller et beløp denne uka for å starte en rekke." }),
    next ? el("p", { class: "small", text: `Neste merke: ${next.name} – ${next.hint}` }) : el("p", { class: "small", text: "Alle merkene er dine! 🏆" }),
    el("details", { class: "badges" },
      el("summary", { text: `Merker (${badges.filter((b) => b.done).length} av ${badges.length})` }),
      el("div", { class: "badge-grid" }, ...badges.map((b) => el("div", { class: `badge${b.done ? " done" : ""}` },
        el("span", { class: "badge-icon", text: b.done ? "★" : "☆" }),
        el("span", { class: "badge-name", text: b.name }),
        el("span", { class: "badge-hint", text: b.done ? "Oppnådd" : b.hint }))))),
    el("details", { class: "badges" },
      el("summary", { text: "Slik får du poeng" }),
      el("ul", { class: "points-rules" },
        el("li", { text: `Kjøp eller kvittering ført innen to dager: ${POINTS.logged} (maks ${POINTS.loggedPerDay} per dag)` }),
        el("li", { text: `Post som holdt budsjettet en måned: ${POINTS.budget}` }),
        el("li", { text: `Månedsavslutning: ${POINTS.close}` }),
        el("li", { text: `Innskudd på et sparemål: ${POINTS.deposit} (én gang per mål per dag)` }),
        el("li", { text: `Sparemål nådd: ${POINTS.goal}` }),
        featureOn("treatlimit") ? el("li", { text: `Kos under grensen en måned: ${POINTS.treats}` }) : null)));
}

// ---- Prizes ----

const PRIZE_EXAMPLES = [["Kino", 150, true], ["Takeaway", 80, true], ["Ny bok", 200, true]];
let prizeForm = null; // null, or the prize being edited ({} = new)

function claimPrize(r) {
  const label = `Tok ut «${r.name}»`;
  Store.batch(label, () => {
    Store.addEvent({ kind: "claim", ref: r.id, points: -r.points });
    if (!r.repeat) Store.saveReward({ ...r, claimed_at: isoDate(new Date()) }, label);
  });
  render();
  celebrate(`${r.name} – kos deg, du har fortjent det!`);
  showToast(`🎉 ${r.name} – kos deg, du har fortjent det!`, () => undoSteps(1));
}

function renderPrizes() {
  const card = document.getElementById("prizeCard");
  card.hidden = !featureOn("prizes");
  if (card.hidden) return;
  const points = Store.points();
  const prizes = Store.rewards();
  const open = prizes.filter((r) => !r.claimed_at);
  const claimed = prizes.filter((r) => r.claimed_at);
  const rows = open.map((r) => el("div", { class: `prize-row${points >= r.points ? " ready" : ""}` },
    el("button", { type: "button", class: "prize-main", onclick: () => { prizeForm = r; renderPrizes(); } },
      el("span", { class: "prize-name", text: r.name }),
      el("span", { class: "prize-meta", text: `${Math.min(points, r.points)} av ${r.points} p${r.repeat ? "" : " · engangs"}` })),
    points >= r.points
      ? el("button", { type: "button", class: "btn-primary small-btn", text: "Ta ut", onclick: () => claimPrize(r) })
      : null,
    el("div", { class: "goal-track" }, el("div", { style: `width:${Math.min(100, (points / (r.points || 1)) * 100)}%` }))));
  const form = prizeForm ? prizeEditor(prizeForm) : null;
  document.getElementById("prizeBox").replaceChildren(...[
    ...(prizes.length ? rows : [el("p", { class: "muted small", text: "Hva har du lyst på? Legg inn egne premier med en pris i poeng." }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Legg til forslag: kino, takeaway og ny bok",
        onclick: () => { Store.batch("Premieforslag", () => PRIZE_EXAMPLES.forEach(([name, p, repeat], i) => Store.saveReward({ name, points: p, repeat, sort: i }))); render(); } })]),
    form,
    claimed.length ? el("details", { class: "badges" }, el("summary", { text: `Tatt ut (${claimed.length})` }),
      ...claimed.map((r) => el("div", { class: "prize-claimed", text: `${r.name} · ${shortDate(r.claimed_at)}` }))) : null].filter(Boolean));
}

function prizeEditor(r) {
  const name = el("input", { type: "text", id: "prizeName", value: r.name || "", placeholder: "F.eks. kino", autocomplete: "off" });
  const pts = el("input", { type: "text", inputmode: "numeric", id: "prizePoints", value: r.points ? String(r.points) : "", placeholder: "150" });
  const repeat = el("input", { type: "checkbox", id: "prizeRepeat", checked: r.id ? (r.repeat ? true : null) : true });
  return el("form", { class: "micro-form prize-form", onsubmit: (e) => {
    e.preventDefault();
    const p = parseAmount(pts.value);
    if (!name.value.trim()) { name.classList.add("invalid"); return; }
    if (!(p > 0)) { pts.classList.add("invalid"); return; }
    Store.saveReward({ ...r, name: name.value, points: p, repeat: repeat.checked });
    prizeForm = null;
    render();
  } },
  el("div", { class: "row" },
    el("div", { class: "field" }, el("label", { for: "prizeName", text: "Premie" }), name),
    el("div", { class: "field" }, el("label", { for: "prizePoints", text: "Poeng" }), pts)),
  el("label", { class: "feature-row" }, repeat, el("span", { text: "Kan tas ut flere ganger" })),
  el("div", { class: "suggest-actions" },
    el("button", { type: "submit", class: "btn-primary small-btn", text: "Lagre" }),
    el("button", { type: "button", class: "btn-ghost small-btn", text: "Avbryt", onclick: () => { prizeForm = null; renderPrizes(); } }),
    r.id ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Slett",
      onclick: () => { Store.deleteReward(r.id); prizeForm = null; showToast(`Slettet «${r.name}»`, () => undoSteps(1)); render(); } }) : null));
}

// ---- Find money (read only) ----

function renderFindMoney() {
  const card = document.getElementById("findMoneyCard");
  card.hidden = !featureOn("findmoney");
  if (card.hidden) return;
  const ym = todayYm();
  const items = filteredItems().filter((it) => !it.synthetic && it.kind === "expense" && activeIn(it, ym) && !it.end_ym && !isHiddenPrivate(it));
  const open = (it) => () => openItemDialog(Store.item(it.id));
  const row = (it, text, amount, extra = null) => el("div", { class: "find-row" },
    el("button", { type: "button", class: "find-main", onclick: open(it) },
      el("span", { class: "find-name", text: it.name }), el("span", { class: "find-meta", text })),
    amount ? el("span", { class: "find-amt", text: amount }) : null, extra);
  const sections = [];
  const subs = items.filter((it) => isSubscriptionCategory(it.category) || it.review)
    .sort((a, b) => monthly(b, ym) - monthly(a, ym));
  if (subs.length) {
    const sum = subs.reduce((n, it) => n + monthly(it, ym), 0);
    sections.push(el("div", { class: "find-section" },
      el("h3", { class: "settings-sub", text: `Abonnementer: ${kr(sum)}/mnd · ${kr(sum * 12)}/år` }),
      ...subs.map((it) => row(it, `${kr(monthly(it, ym) * 12)} i året`, `${kr(monthly(it, ym))}/mnd`,
        el("button", { type: "button", class: "btn-ghost small-btn", text: "Si opp", onclick: () => cancelItem(it, lastPaidMonth(it)) })))));
  }
  const yearAgo = shiftYm(ym, -12);
  const rises = priceChangeRows(items).filter((r) => r.to > r.from && r.change.from_ym > yearAgo && r.change.from_ym <= shiftYm(ym, 3))
    .sort((a, b) => b.perMonth - a.perMonth);
  if (rises.length) {
    sections.push(el("div", { class: "find-section" },
      el("h3", { class: "settings-sub", text: "Prisøkninger" }),
      ...rises.slice(0, 6).map((r) => row(r.item, `${kr(r.from)} → ${kr(r.to)}${percent(r.from, r.to)} fra ${monthShort(r.change.from_ym)}`, `+${kr(r.perMonth * 12)}/år`))));
  }
  const months = [1, 2, 3].map((n) => shiftYm(ym, -n));
  const actsBy = new Map(months.map((m) => [m, Store.actualsFor(m)]));
  // Variable items that have been over (or clearly under) budget three months
  // in a row: a new budget from the average, set with one tap
  const trend = items.filter((it) => it.type === "variable").map((it) => {
    const spent = months.map((m) => actualOf(it, actsBy.get(m), m));
    const diffs = months.map((m, i) => (spent[i] === null ? null : spent[i] - monthly(it, m)));
    return { it, spent, diffs };
  }).filter((x) => x.diffs.every((d) => d !== null))
    .map((x) => ({ it: x.it, avg: Math.round(x.diffs.reduce((n, d) => n + d, 0) / 3),
      spentAvg: Math.round(x.spent.reduce((n, v) => n + v, 0) / 3), diffs: x.diffs }));
  const adjustable = (it) => !it.interval_days && !it.members && (it.frequency || 1) === 1;
  const newBudget = (o) => Math.max(100, Math.round(o.spentAvg / 100) * 100);
  const adjustBtn = (o) => (adjustable(o.it) && newBudget(o) !== monthly(o.it, ym)
    ? el("button", { type: "button", class: "btn-ghost small-btn", text: `Sett til ${kr(newBudget(o))}`,
      onclick: () => {
        const amount = newBudget(o);
        Store.setPriceChange(o.it.id, ym, amount);
        render();
        showToast(`Budsjettet for «${o.it.name}» er ${kr(amount)} fra ${monthShort(ym)}`, () => undoSteps(1));
      } }) : null);
  const over = trend.filter((o) => o.diffs.every((d) => d > 0)).sort((a, b) => b.avg - a.avg);
  if (over.length) {
    sections.push(el("div", { class: "find-section" },
      el("h3", { class: "settings-sub", text: "Over budsjett tre måneder på rad" }),
      el("p", { class: "muted small", text: "Øk budsjettet så det stemmer, eller se om noe kan kuttes." }),
      ...over.map((o) => row(o.it, `brukt i snitt ${kr(o.spentAvg)}`, `+${kr(o.avg)}/mnd`, adjustBtn(o)))));
  }
  const under = trend.filter((o) => o.diffs.every((d) => d < 0) && -o.avg >= Math.max(100, monthly(o.it, ym) * 0.15))
    .sort((a, b) => a.avg - b.avg);
  if (under.length) {
    sections.push(el("div", { class: "find-section" },
      el("h3", { class: "settings-sub", text: "Under budsjett tre måneder på rad" }),
      el("p", { class: "muted small", text: "Et lavere budsjett frigjør pengene til sparing." }),
      ...under.map((o) => row(o.it, `brukt i snitt ${kr(o.spentAvg)}`, `−${kr(-o.avg)}/mnd`, adjustBtn(o)))));
  }
  const big = items.filter((it) => it.type === "variable" && !isSubscriptionCategory(it.category))
    .sort((a, b) => monthly(b, ym) - monthly(a, ym)).slice(0, 3);
  if (big.length) {
    sections.push(el("div", { class: "find-section" },
      el("h3", { class: "settings-sub", text: "Største varierende poster" }),
      ...big.map((it) => row(it, `10 % mindre gir ${kr(Math.round(monthly(it, ym) * 1.2))} i året`, `${kr(monthly(it, ym))}/mnd`))));
  }
  document.getElementById("findMoneyBox").replaceChildren(...(sections.length ? sections
    : [el("p", { class: "muted small", text: "Ingenting å peke på ennå. Kommer det prisøkninger eller abonnementer, dukker de opp her." })]));
}

// ---- Savings accounts ----
// The balance as typed in (or from the bank import), plus what is recorded as
// put into the account's goals since. Set against the goals kept on it.

function savingsFigures(a) {
  const balance = Store.setting(`balance:${a.id}`);
  const goals = Store.goals().filter((g) => g.account_id === a.id && goalVisible(g));
  const allGoals = new Set(Store.goals().filter((g) => g.account_id === a.id).map((g) => g.id));
  const since = balance ? Store.events({ kind: "deposit" })
    .filter((e) => allGoals.has(e.ref) && e.updated_at > balance.at && e.date >= balance.date)
    .reduce((s, e) => s + e.amount, 0) : 0;
  const goalSum = goals.reduce((s, g) => s + g.saved, 0);
  const now = balance ? balance.amount + since : null;
  return { balance, goals, since, goalSum, now, free: now === null ? null : now - goalSum };
}

function renderSavingsAccounts() {
  const card = document.getElementById("savingsCard");
  const accounts = savingsAccounts().filter((a) => !a.hidden && accountVisible(a));
  card.hidden = !featureOn("savingsbalance") || !accounts.length;
  if (card.hidden) return;
  const today = isoDate(new Date());
  const sorters = [["name", "Navn", (x, y) => byName(x.a, y.a)], ["amount", "Mest penger", byAmountDesc((r) => r.f.now)]];
  const rows = sortedBy("savings", accounts.map((a) => ({ a, f: savingsFigures(a) })), sorters);
  const known = rows.filter((r) => r.f.now !== null);
  const estimated = known.some((r) => r.f.since);
  document.getElementById("savingsBox").replaceChildren(...[
    known.length ? el("div", { class: "payday-big good", text: `${estimated ? "≈ " : ""}${kr(known.reduce((s, r) => s + r.f.now, 0))}` }) : null,
    el("p", { class: "muted small", text: known.length === rows.length ? "Til sammen på sparekontoene"
      : known.length ? `Til sammen på ${known.length} av ${rows.length} sparekontoer – resten mangler saldo`
        : "Skriv inn det som står på hver sparekonto nå." }),
    rows.length > 1 ? sortToggle("savings", sorters) : null,
    ...rows.map(({ a, f }) => {
      const input = balanceInput(a);
      const age = f.balance ? daysBetween(f.balance.date, today) : null;
      const lines = [];
      if (age !== null) lines.push(age <= 0 ? "Oppdatert i dag" : age === 1 ? "Oppdatert i går" : `Oppdatert ${shortDate(f.balance.date)}`);
      if (f.since) lines.push(`≈ ${kr(f.now)} nå, med ${kr(f.since)} ført på sparemål siden`);
      if (f.goals.length && f.now !== null) lines.push(`${kr(f.goalSum)} hører til ${f.goals.map((g) => g.name).join(", ")}`);
      return el("div", { class: "balance-row savings-row", "data-nav": `savings:${a.id}` },
        el("label", { for: input.id }, a.name, " ", accountNumberChip(a)), input,
        lines.length ? el("span", { class: "muted", text: lines.join(" · ") }) : null,
        f.goals.length && f.free !== null
          ? el("span", { class: `cover-line ${f.free < 0 ? "bad-text" : "good-text"}`, text: f.free < 0
            ? `Målene er ført med ${kr(-f.free)} mer enn det som står på kontoen`
            : `${kr(f.free)} er ikke satt av til noe mål` }) : null);
    })].filter(Boolean));
}

// ---- Month close ----
// Days 1–10 of a month: a short look back at the previous one. What can be
// checked is ticked by itself; the rest can be ticked or skipped.

const CLOSE_DAYS = 10;

function closeYm() {
  return shiftYm(todayYm(), -1);
}

function monthCloseDue() {
  return featureOn("monthclose") && !beforeStart(closeYm()) && new Date().getDate() <= CLOSE_DAYS && !Store.event(`close:${closeYm()}`)
    && Store.items().length > 0;
}

// The bank import reached the last days of the month
function importedThrough(ym) {
  const upto = Store.setting("last_import")?.upto;
  return !!upto && upto >= payDate(ym, daysInMonth(ym) - 2);
}

function missingIn(ym) {
  const acts = Store.actualsFor(ym);
  let n = 0;
  for (const it of monthItems(ym).filter((x) => !x.synthetic && x.type === "variable")) {
    if (it.interval_days && it.anchor_date) {
      const entered = acts.payments.get(it.id);
      n += paymentDays(it, ym).filter((day) => payDate(ym, day) >= it.anchor_date && !entered?.has(day)).length;
    } else if (!acts.has(it.id)) n++;
  }
  return n;
}

// Unused budget on variable items, no more than what was actually left over
function monthSurplus(ym) {
  const items = monthItems(ym).filter((it) => !it.synthetic);
  const acts = Store.actualsFor(ym);
  const kept = [];
  const unusedOf = new Map();
  let unused = 0;
  for (const it of items.filter((x) => x.kind === "expense" && x.type === "variable" && !x.interval_days)) {
    if (!acts.has(it.id)) continue;
    const budget = monthly(it, ym);
    const actual = acts.get(it.id);
    if (budget > 0 && actual <= budget) { kept.push(it); unused += budget - actual; unusedOf.set(it.id, budget - actual); }
  }
  const t = totals(items, acts, ym);
  const left = Math.max(0, t.incomeActual - t.expenseActual);
  return { kept, unused, unusedOf, amount: Math.min(unused, left), left };
}

function budgetEvents(ym, items) {
  for (const it of items) Store.addEvent({ id: `budget:${ym}:${it.id}`, kind: "budget", ref: it.id, points: POINTS.budget, date: isoDate(new Date()) });
}

// If a month was never closed, its kept budgets still count after day 10
function awardOldBudgets() {
  const ym = closeYm();
  if (beforeStart(ym) || new Date().getDate() <= CLOSE_DAYS || Store.event(`close:${ym}`) || Store.setting(`budgets:${ym}`)) return;
  const { kept } = monthSurplus(ym);
  if (!kept.length && !treatsUnderLimit(ym)) return;
  Store.batch(`Budsjett holdt i ${monthShort(ym)}`, () => {
    budgetEvents(ym, kept);
    treatEvent(ym);
    Store.setSetting(`budgets:${ym}`, true);
  });
}

let closeSplit = 80; // % of the surplus to savings
const closeCarry = new Set(); // items whose unused budget follows them into next month

// What is taken along: each chosen item's unused budget, no more in all than what is left over
function carryPlan(s) {
  const out = new Map();
  let room = s.amount;
  for (const it of s.kept) {
    if (!closeCarry.has(it.id) || room <= 0) continue;
    const kr = Math.min(s.unusedOf.get(it.id), room);
    if (kr > 0) { out.set(it.id, kr); room -= kr; }
  }
  return out;
}

// How the month went: the result against the budget and the items that
// stood out (at least 100 kr off)
function monthSummary(ym) {
  const items = monthItems(ym);
  const acts = Store.actualsFor(ym);
  const t = totals(items, acts, ym);
  const diffs = items.filter((it) => it.kind === "expense" && !it.synthetic).map((it) => {
    const actual = actualOf(it, acts, ym);
    return actual === null ? null : { it, actual, budget: monthly(it, ym), diff: actual - monthly(it, ym) };
  }).filter(Boolean);
  return {
    t, result: t.incomeActual - t.expenseActual, budget: t.incomeBudget - t.expenseBudget,
    over: diffs.filter((x) => x.diff >= 100).sort((a, b) => b.diff - a.diff).slice(0, 3),
    under: diffs.filter((x) => x.diff <= -100).sort((a, b) => a.diff - b.diff).slice(0, 2),
  };
}

function monthSummaryBox(ym) {
  const m = monthSummary(ym);
  const name = MONTH_NAMES[Number(ym.slice(5)) - 1];
  const vs = m.result - m.budget;
  return el("div", { class: "close-summary" },
    el("div", { class: "close-result" },
      el("span", { text: `Slik gikk ${name}` }),
      el("strong", { class: m.result >= 0 ? "good-text" : "bad-text", text: `${m.result >= 0 ? "+" : "−"}${kr(Math.abs(m.result))}` })),
    el("p", { class: "muted small", text: `Inn ${kr(m.t.incomeActual)} · ut ${kr(m.t.expenseActual)} · ${Math.abs(vs) < 100 ? "som budsjettert"
      : `${kr(Math.abs(vs))} ${vs > 0 ? "bedre" : "dårligere"} enn budsjettet`}` }),
    ...m.over.map((x) => el("div", { class: "close-diff" },
      el("span", { class: "name", text: x.it.name }),
      el("span", { class: "bad-text", text: `+${kr(x.diff)} over` }))),
    ...m.under.map((x) => el("div", { class: "close-diff" },
      el("span", { class: "name", text: x.it.name }),
      el("span", { class: "good-text", text: `${kr(-x.diff)} under` }))));
}

function renderMonthClose() {
  const card = document.getElementById("closeCard");
  card.hidden = !monthCloseDue();
  if (card.hidden) return;
  const ym = closeYm();
  const name = MONTH_NAMES[Number(ym.slice(5)) - 1];
  const ticks = Store.setting(`close:${ym}`) || {};
  const tick = (key) => (e) => { Store.setSetting(`close:${ym}`, { ...(Store.setting(`close:${ym}`) || {}), [key]: e.target.checked }); renderMonthClose(); };
  const missing = missingIn(ym);
  const balances = spendingAccounts().map((a) => Store.setting(`balance:${a.id}`));
  const fresh = balances.every((b) => b && daysBetween(b.date, isoDate(new Date())) <= BALANCE_FRESH_DAYS);
  const steps = [
    ["Kvitteringskøen er tom", receiptQueueCount === 0, receiptQueueCount ? `${receiptQueueCount} venter` : ""],
    [`Beløp ført for alle poster i ${name}`, missing === 0, missing ? `${missing} mangler – se Måned` : ""],
    ["Saldoen er oppdatert", fresh, fresh ? "" : "Oppdater den på Oversikt"],
    ["Bankimport kjørt (valgfritt)", !!ticks.import || importedThrough(ym), "", "import"],
    ["Avsetninger overført", !!ticks.transfers, "", "transfers"],
  ];
  const s = monthSurplus(ym);
  const goals = Store.goals().filter((g) => g.target > g.saved);
  const goalSel = el("select", { id: "closeGoal", "aria-label": "Sparemål" }, el("option", { value: "", text: "Ikke sett av" }),
    ...goals.map((g) => el("option", { value: g.id, text: g.name })));
  goalSel.value = Store.setting("close_goal") && goals.some((g) => g.id === Store.setting("close_goal")) ? Store.setting("close_goal") : (goals[0]?.id || "");
  const carry = carryPlan(s);
  const carried = [...carry.values()].reduce((a, b) => a + b, 0);
  const pool = s.amount - carried;
  const save = Math.round((pool * closeSplit) / 100);
  const treat = pool - save;
  const next = MONTH_NAMES[Number(shiftYm(ym, 1).slice(5)) - 1];
  // A third choice: the unused budget follows the item into next month
  const carryBox = s.kept.some((it) => s.unusedOf.get(it.id) > 0) ? el("div", { class: "close-carry" },
    el("p", { class: "small", text: `Ta med til ${next} (ekstra budsjett på posten):` }),
    ...s.kept.filter((it) => s.unusedOf.get(it.id) > 0).map((it) => el("label", { class: "close-carry-row" },
      el("input", { type: "checkbox", checked: closeCarry.has(it.id) || null,
        onchange: (e) => { if (e.target.checked) closeCarry.add(it.id); else closeCarry.delete(it.id); renderMonthClose(); } }),
      el("span", { text: it.name }),
      el("span", { class: "muted small", text: carry.has(it.id) ? `+${kr(carry.get(it.id))} i ${next}` : `${kr(s.unusedOf.get(it.id))} ubrukt` })))) : null;
  const surplus = s.amount > 0 ? el("div", { class: "close-surplus" },
    el("p", {}, s.kept.length ? `Du holdt budsjettet på ${s.kept.map((it) => it.name).join(", ")} – ` : "", el("strong", { text: `${kr(s.amount)} til overs` })),
    carryBox,
    pool > 0 ? el("label", { class: "close-split", for: "closeSplit" }, el("span", { text: `Kos ${kr(treat)}` }),
      el("input", { type: "range", id: "closeSplit", min: "0", max: "100", step: "10", value: String(closeSplit),
        oninput: (e) => { closeSplit = Number(e.target.value); renderMonthClose(); document.getElementById("closeSplit")?.focus(); } }),
      el("span", { text: `Spar ${kr(save)}` })) : el("p", { class: "muted small", text: `Alt tas med til ${next}.` }),
    goals.length && pool > 0 ? el("div", { class: "field" }, el("label", { for: "closeGoal", text: "Spar på" }), goalSel) : null)
    : el("p", { class: "muted small", text: s.kept.length ? `Du holdt budsjettet på ${s.kept.map((it) => it.name).join(", ")}.` : "Ingen ubrukt budsjett å fordele denne gangen – det er helt greit." });
  document.getElementById("closeBox").replaceChildren(
    monthSummaryBox(ym),
    el("p", { class: "muted small", text: "Fem minutter, så er måneden lagt bak deg. Du kan fullføre selv om ikke alt er krysset av." }),
    el("ul", { class: "close-steps" }, ...steps.map(([text, done, hint, key]) => el("li", { class: done ? "done" : "" },
      key ? el("label", {}, el("input", { type: "checkbox", checked: done || null, onchange: tick(key) }), el("span", { text }))
        : el("span", {}, el("span", { class: "close-check", text: done ? "✓" : "○" }), text),
      hint ? el("span", { class: "muted small close-hint", text: hint }) : null))),
    surplus,
    el("div", { class: "suggest-actions" },
      el("button", { type: "button", class: "btn-primary", text: `Fullfør ${name}`, onclick: () => finishMonth(ym, s, save, treat, goalSel.value, carry) })));
}

function finishMonth(ym, s, save, treat, goalId, carry = new Map()) {
  const name = MONTH_NAMES[Number(ym.slice(5)) - 1];
  const label = `Avsluttet ${name}`;
  const goal = goalId ? Store.goals().find((g) => g.id === goalId) : null;
  let deposit = 0;
  let treatPoints = 0;
  Store.batch(label, () => {
    if (goal && save > 0) deposit = depositToGoal(goal, save, label);
    if (carry.size) Store.setSetting(`carry:${shiftYm(ym, 1)}`, { ...(Store.setting(`carry:${shiftYm(ym, 1)}`) || {}), ...Object.fromEntries(carry) }, "Budsjett tatt med");
    budgetEvents(ym, s.kept);
    if (treatEvent(ym)) treatPoints = POINTS.treats;
    Store.addEvent({ id: `close:${ym}`, kind: "close", ref: ym, amount: s.amount, points: POINTS.close });
    if (goalId) Store.setSetting("close_goal", goalId);
  });
  render();
  const pts = featureOn("points") ? POINTS.close + s.kept.length * POINTS.budget + deposit + treatPoints : 0;
  celebrate(`${name[0].toUpperCase()}${name.slice(1)} er avsluttet!${treat > 0 ? ` Kos for ${kr(treat)} – fortjent!` : ""}${pointsText(pts)}`);
  const carried = [...carry.values()].reduce((a, b) => a + b, 0);
  showToast(`🎉 ${label}${goal && save > 0 ? ` · ${kr(save)} på «${goal.name}»` : ""}${treat > 0 ? ` · kos for ${kr(treat)}` : ""}${carried ? ` · ${kr(carried)} tatt med` : ""}${pointsText(pts)}`, () => undoSteps(1));
  closeCarry.clear();
}

document.getElementById("addPrizeBtn").addEventListener("click", () => { prizeForm = {}; renderPrizes(); document.getElementById("prizeName")?.focus(); });

// ---- Treats: tagged receipt lines ----

// Tagged lines from receipts dated after `after`: [{ date, ym, tag, text, amount }]
function treatLines(after) {
  const out = [];
  const hidden = hiddenItemIds();
  for (const p of Store.purchases({ after })) {
    if (!p.lines || purchaseHidden(p, hidden)) continue;
    for (const l of JSON.parse(p.lines)) {
      if (l.tag && LINE_TAGS[l.tag]) out.push({ date: p.date, ym: p.ym, tag: l.tag, text: l.text, amount: l.amount });
    }
  }
  return out;
}

// Tag the lines of older receipts: learned tags first, Claude for the rest.
// Every line gets a tag ("" = ordinary) so it isn't asked about again.
let tagging = null; // null, "running" or an error message

async function tagOldReceipts() {
  tagging = "running";
  renderTreats();
  try {
    const rows = Store.purchases().filter((p) => p.lines && !purchaseHidden(p) && JSON.parse(p.lines).some((l) => !("tag" in l)));
    const learned = learnedTagRules();
    const ask = [...new Set(rows.flatMap((p) => JSON.parse(p.lines).filter((l) => !("tag" in l) && !learned.has(lineKey(l.text))).map((l) => l.text)))];
    const answers = ask.length ? await tagLineTexts(ask) : new Map();
    let lines = 0;
    const changes = rows.map((p) => ({ id: p.id, receipt: p.receipt_id, lines: JSON.parse(p.lines).map((l) => {
      if ("tag" in l) return l;
      const tag = learned.has(lineKey(l.text)) ? learned.get(lineKey(l.text)) : answers.get(l.text) ?? "";
      if (tag) lines++;
      return { ...l, tag };
    }) }));
    const receipts = new Set(changes.map((c) => c.receipt)).size;
    const label = `Merket varer i ${receipts} ${receipts === 1 ? "kvittering" : "kvitteringer"}`;
    Store.setPurchaseLines(changes, label);
    tagging = null;
    render();
    showToast(`${label} · ${lines} ${lines === 1 ? "vare" : "varer"} til kos og småkjøp`, () => undoSteps(1));
  } catch (e) {
    tagging = e instanceof ReceiptError ? e.message : "Noe gikk galt. Prøv igjen.";
    if (!(e instanceof ReceiptError)) console.warn("tagging", e);
    renderTreats();
  }
}

function treatLimitBox(total) {
  const limit = treatLimit();
  const left = limit - total;
  const input = el("input", { type: "text", inputmode: "numeric", class: "amount-input buffer-input", id: "treatLimit",
    value: String(limit), "aria-label": "Grense for kos per måned",
    onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
    onchange: (e) => {
      const n = parseAmount(e.target.value);
      if (n === null || Number.isNaN(n) || n < 0) { e.target.classList.add("invalid"); return; }
      Store.setSetting("treat_limit", n, "Grense for kos");
      rerenderKeepingFocus();
    } });
  return el("div", { class: `treat-limit${left < 0 ? " over" : ""}` },
    el("div", { class: "spend-top" },
      el("span", { class: "name", text: left >= 0 ? `${kr(left)} igjen av grensen` : `${kr(-left)} over grensen` }),
      el("span", { class: "amt", text: `${kr(total)} av ${kr(limit)}` })),
    el("div", { class: "bar" }, el("span", { style: `width:${Math.min(100, Math.round((total / (limit || 1)) * 100))}%` })),
    el("div", { class: "buffer-row" },
      el("label", { for: "treatLimit", text: featureOn("points") ? `Grense per måned · ${POINTS.treats} poeng når du holder deg under` : "Grense per måned" }),
      input, el("span", { class: "muted", text: "kr" })));
}

// Receipts read before lines were tagged
function untaggedReceipts() {
  return new Set(Store.purchases().filter((p) => p.lines && !purchaseHidden(p) && JSON.parse(p.lines).some((l) => !("tag" in l)))
    .map((p) => p.receipt_id)).size;
}

const sumOf = (list) => Math.round(list.reduce((n, l) => n + l.amount, 0));

function treatLimit() {
  return Store.setting("treat_limit") ?? 500;
}

// A month under the limit, counted only when it has tagged receipts
function treatsUnderLimit(ym) {
  if (!featureOn("treatlimit") || !Store.purchases({ ym }).some((p) => p.lines && JSON.parse(p.lines).some((l) => "tag" in l))) return false;
  return sumOf(treatLines(`${ym}-00`).filter((l) => l.ym === ym)) <= treatLimit();
}

function treatEvent(ym) {
  return treatsUnderLimit(ym) ? Store.addEvent({ id: `treats:${ym}`, kind: "treats", ref: ym, points: POINTS.treats, date: isoDate(new Date()) }) : null;
}

function renderTreats() {
  const card = document.getElementById("treatCard");
  card.hidden = !featureOn("treats");
  if (card.hidden) return;
  const ym = todayYm();
  const lines = treatLines(`${shiftYm(ym, -3)}-00`);
  const now = lines.filter((l) => l.ym === ym);
  const total = sumOf(now);
  const byTag = Object.keys(LINE_TAGS).map((tag) => ({ tag, sum: sumOf(now.filter((l) => l.tag === tag)) })).filter((t) => t.sum > 0)
    .sort((a, b) => b.sum - a.sum);
  const earlier = [1, 2, 3].map((n) => shiftYm(ym, -n)).filter((m) => Store.purchases({ ym: m }).some((p) => p.lines));
  const avg = earlier.length ? Math.round(sumOf(lines.filter((l) => earlier.includes(l.ym))) / earlier.length) : null;
  const since = addDays(isoDate(new Date()), -90);
  const top = [...groupBy(lines.filter((l) => l.date > since), (l) => lineKey(l.text))]
    .map(([, ls]) => ({ text: ls[0].text, count: ls.length, sum: sumOf(ls) }))
    .filter((t) => t.count > 1).sort((a, b) => b.sum - a.sum).slice(0, 5);
  const max = Math.max(1, ...byTag.map((t) => t.sum));
  const untagged = untaggedReceipts();
  const monthName = MONTH_NAMES[Number(ym.slice(5)) - 1];
  document.getElementById("treatBox").replaceChildren(...[
    lines.length || now.length
      ? el("p", { class: "treat-big" }, el("strong", { text: kr(total) }), ` på kos og småkjøp i ${monthName}`)
      : el("p", { class: "muted small", text: "Ta bilde av kvitteringene, så ser du her hvor mye som går til godteri, snacks, brus og lignende." }),
    avg !== null ? el("p", { class: "muted small", text: `I snitt ${kr(avg)} i måneden ${earlier.length === 1 ? "den siste måneden" : `de siste ${earlier.length} månedene`}.` }) : null,
    featureOn("treatlimit") ? treatLimitBox(total) : null,
    byTag.length ? el("div", { class: "treat-tags" }, ...byTag.map((t) => el("div", { class: "treat-row" },
      el("span", { class: "treat-name", text: LINE_TAGS[t.tag] }),
      el("span", { class: "treat-bar" }, el("span", { style: `width:${Math.round((t.sum / max) * 100)}%` })),
      el("span", { class: "treat-amt", text: kr(t.sum) })))) : null,
    top.length ? el("details", { class: "badges" },
      el("summary", { text: "Går igjen de siste 90 dagene" }),
      ...top.map((t) => el("div", { class: "treat-top" },
        el("span", { text: t.text }), el("span", { class: "muted", text: `${t.count} ganger · ${kr(t.sum)}` })))) : null,
    untagged ? el("div", { class: "treat-untagged" },
      el("p", { class: "muted small", text: `${untagged} ${untagged === 1 ? "kvittering" : "kvitteringer"} fra før varene ble merket er ikke med.` }),
      tagging && tagging !== "running" ? el("p", { class: "small receipt-status error", text: tagging }) : null,
      receiptApiKey()
        ? el("button", { type: "button", class: "btn-ghost small-btn", disabled: tagging === "running" || null,
          text: tagging === "running" ? "Merker …" : "Merk dem nå", onclick: tagOldReceipts })
        : el("p", { class: "muted small", text: "Legg inn en API-nøkkel under Oppsett → Lese kvitteringer for å merke dem." })) : null,
    el("p", { class: "muted small", text: "Bare kvitteringer du har tatt bilde av eller delt er med. Merkene endrer ikke budsjettet." }),
  ].filter(Boolean));
}

function renderSpar() {
  renderPoints();
  renderMonthClose();
  document.getElementById("suggestCard").hidden = !featureOn("suggest");
  if (featureOn("suggest")) renderSuggestions();
  document.getElementById("microCard").hidden = !featureOn("micro");
  if (featureOn("micro")) renderMicro();
  renderSavingsAccounts();
  renderGoals();
  document.getElementById("loanCard").hidden = !featureOn("loans");
  if (featureOn("loans")) renderLoans();
  document.getElementById("worthCard").hidden = !featureOn("worth");
  if (featureOn("worth")) renderWorth();
  renderPrizes();
  renderTreats();
  renderFindMoney();
}
