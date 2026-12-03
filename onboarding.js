// First steps in an empty app: a welcome card and a short wizard. Nothing is
// saved before the last step, and then as one undo step.

// ---- Welcome card ----

function renderWelcome() {
  const box = document.getElementById("welcomeCard");
  if (!featureOn("onboarding") || Store.items().length) { box.replaceChildren(); return; }
  const button = (text, onclick, primary = false) =>
    el("button", { type: "button", class: primary ? "btn-primary" : "btn-ghost", text, onclick });
  box.replaceChildren(el("div", { class: "card welcome-card" },
    el("h2", {}, el("span", { text: "Velkommen til Draupnir" })),
    el("p", { class: "muted", text: "Se hva du har igjen, hva som skal betales, og hva du kan spare. Det tar et par minutter å komme i gang." }),
    el("div", { class: "welcome-actions" },
      button("Kom i gang", openWelcome, true),
      button("Jeg har data i Dropbox", () => {
        setTab("settings");
        const b = document.getElementById("syncConnectBtn");
        openSettingsCardOf(b);
        b.scrollIntoView({ block: "center" });
        b.focus();
      }),
      button("Prøv med eksempler", seed))));
}

// ---- Wizard ----

const welcomeDialog = document.getElementById("welcomeDialog");
let welcome = null; // { step, income, bills, balance }

function openWelcome() {
  welcome = {
    step: 0,
    income: { name: "Lønn", amount: "", day: "", variable: false },
    // The names come from the example items; their amounts and dates do not
    bills: SEED_ITEMS.filter(([kind]) => kind === "expense").map(([, name, category, subcategory, type, frequency]) =>
      ({ name, category, subcategory, type, frequency, on: false, amount: "" })),
    balance: "",
  };
  renderWelcomeStep();
  welcomeDialog.showModal();
}

// Amount typed in a field: a number, or null when empty or not a number
function welcomeAmount(text) {
  const n = parseAmount(text);
  return n === null || Number.isNaN(n) ? null : n;
}

function welcomeBills() {
  return welcome.bills.filter((b) => b.on);
}

function welcomeForecast() {
  return (welcomeAmount(welcome.income.amount) ?? 0)
    - welcomeBills().reduce((s, b) => s + Math.round((welcomeAmount(b.amount) ?? 0) / b.frequency), 0);
}

const WELCOME_STEPS = [
  ["Hva får du inn?", () => {
    const i = welcome.income;
    const day = el("select", { id: "wDay", onchange: (e) => { i.day = e.target.value; } },
      el("option", { value: "", text: "Vet ikke" }),
      ...Array.from({ length: 30 }, (_, n) => el("option", { value: String(n + 1), text: `${n + 1}.` })),
      el("option", { value: "31", text: "Siste dag i måneden" }));
    day.value = i.day;
    return [
      el("p", { class: "muted small", text: "Ta den største inntekten først. Omtrent holder. Flere kan du legge til senere." }),
      el("div", { class: "field" }, el("label", { for: "wName", text: "Navn" }),
        el("input", { type: "text", id: "wName", value: i.name, autocomplete: "off", oninput: (e) => { i.name = e.target.value; } })),
      el("div", { class: "row" },
        el("div", { class: "field" }, el("label", { for: "wAmount", text: "Beløp i måneden" }),
          el("input", { type: "text", inputmode: "numeric", id: "wAmount", value: i.amount, placeholder: "0", autocomplete: "off",
            oninput: (e) => { i.amount = e.target.value; } })),
        el("div", { class: "field" }, el("label", { for: "wDay", text: "Kommer den" }), day)),
      el("label", { class: "toggle" },
        el("input", { type: "checkbox", id: "wVariable", checked: i.variable || null, onchange: (e) => { i.variable = e.target.checked; } }),
        el("span", { text: "Beløpet varierer fra måned til måned" })),
    ];
  }],
  ["Hva betaler du fast?", () => [
    el("p", { class: "muted small", text: "Kryss av det du har. Vet du ikke beløpet, la feltet stå tomt. Da merkes det som usikkert." }),
    ...welcome.bills.map((b, n) => {
      const amount = el("input", { type: "text", inputmode: "numeric", class: "amount-input", value: b.amount, placeholder: "Beløp",
        "aria-label": `Beløp for ${b.name}`, hidden: b.on ? null : true, autocomplete: "off", oninput: (e) => { b.amount = e.target.value; } });
      return el("div", { class: "welcome-bill" },
        el("label", {}, el("input", { type: "checkbox", id: `wBill${n}`, checked: b.on || null,
          onchange: (e) => { b.on = e.target.checked; amount.hidden = !b.on; if (b.on) amount.focus(); } }),
        el("span", {}, b.name, b.frequency > 1 ? el("span", { class: "muted small", text: ` ${freqLabel(b)}` }) : null)),
        amount);
    })]],
  ["Hva står på kontoen?", () => [
    el("p", { class: "muted small", text: "Saldoen på kontoen du bruker til daglig. Da ser du hva som er igjen til neste utbetaling." }),
    el("div", { class: "field" }, el("label", { for: "wBalance", text: "Saldo nå" }),
      el("input", { type: "text", inputmode: "numeric", id: "wBalance", value: welcome.balance, placeholder: "Kan hoppes over", autocomplete: "off",
        oninput: (e) => { welcome.balance = e.target.value; } })),
  ]],
  ["Klar!", () => {
    const left = welcomeForecast();
    const bills = welcomeBills();
    const unsure = bills.filter((b) => welcomeAmount(b.amount) === null).length;
    return [
      el("div", { class: "close-summary" },
        el("div", { class: "close-result" }, el("span", { text: "Til overs i måneden" }),
          el("strong", { class: left >= 0 ? "good-text" : "bad-text", text: `≈ ${kr(left)}` })),
        el("p", { class: "muted small", text: [`${bills.length} faste utgifter`, unsure ? `${unsure} uten beløp` : ""].filter(Boolean).join(" · ") })),
      el("p", { class: "muted small", text: `Appen teller fra ${monthTitle(todayYm()).toLowerCase()}. Alt kan endres senere, og «Angre» fjerner det du har lagt inn nå.` }),
    ];
  }],
];

function renderWelcomeStep() {
  const [title, content] = WELCOME_STEPS[welcome.step];
  const last = welcome.step === WELCOME_STEPS.length - 1;
  const go = (n) => { welcome.step += n; renderWelcomeStep(); };
  document.getElementById("welcomeForm").replaceChildren(...[
    el("div", { class: "muted small", text: `Steg ${welcome.step + 1} av ${WELCOME_STEPS.length}` }),
    el("h2", { text: title }),
    el("div", { class: "welcome-body" }, ...content()),
    el("div", { class: "dialog-actions" },
      el("button", { type: "button", class: "btn-ghost", text: "Avbryt", onclick: () => welcomeDialog.close() }),
      el("span", { class: "spacer" }),
      welcome.step ? el("button", { type: "button", class: "btn-ghost", text: "Tilbake", onclick: () => go(-1) }) : null,
      el("button", { type: "submit", class: "btn-primary", text: last ? "Lagre" : "Neste" })),
  ]);
  welcomeDialog.scrollTop = 0;
}

// A field with text that isn't a number would be lost without a word
function welcomeBadField() {
  return [...welcomeDialog.querySelectorAll('input[inputmode="numeric"]:not([hidden])')].find((i) => {
    const bad = Number.isNaN(parseAmount(i.value));
    i.classList.toggle("invalid", bad);
    return bad;
  });
}

function saveWelcome() {
  const w = welcome;
  // Data may have come from Dropbox while the dialog was open
  if (Store.items().length && !confirm("Det har kommet inn poster fra en annen enhet. Vil du legge til dette i tillegg?")) return;
  const label = "Kom i gang";
  Store.batch(label, () => {
    const amount = welcomeAmount(w.income.amount);
    if (amount !== null && w.income.name.trim()) {
      Store.saveItem({ kind: "income", name: w.income.name, category: "Arbeid", type: w.income.variable ? "variable" : "fixed",
        frequency: 1, amount, due_day: Number(w.income.day) || null });
    }
    w.bills.filter((b) => b.on).forEach((b, i) => Store.saveItem({
      kind: "expense", name: b.name, category: b.category, subcategory: b.subcategory, type: b.type, frequency: b.frequency,
      mode: b.category === "Transport" && b.type === "variable" ? "spending" : "bill",
      amount: welcomeAmount(b.amount) ?? 0, unsure: welcomeAmount(b.amount) === null, sort: i + 1,
      review: isSubscriptionCategory(b.category),
    }));
    const balance = welcomeAmount(w.balance);
    if (balance !== null) {
      const a = spendingAccounts()[0];
      Store.setSetting(`balance:${a.id}`, { amount: balance, date: isoDate(new Date()), at: Date.now() }, label);
    }
    if (!startYm()) Store.setSetting("start_ym", todayYm(), label);
    Store.setSetting("getright_reviewed", true, label);
  });
  setTab("overview");
  showToast("Lagret", () => undoSteps(1));
}

document.getElementById("welcomeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const bad = welcomeBadField();
  if (bad) { bad.focus(); return; }
  if (welcome.step < WELCOME_STEPS.length - 1) { welcome.step += 1; renderWelcomeStep(); return; }
  welcomeDialog.close();
  saveWelcome();
});
