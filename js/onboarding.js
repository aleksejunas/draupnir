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
      typeof syncUrl === "function" && syncUrl() ? button("Jeg har fått en invitasjon", openPasteInvite) : null,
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
      el("label", { class: "toggle" }, el("input", { type: "checkbox", id: "wTour", checked: true }),
        el("span", { text: "Vis meg rundt etterpå" })),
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

function saveWelcome(thenTour = false) {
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
  if (thenTour) startTour();
}

document.getElementById("welcomeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const bad = welcomeBadField();
  if (bad) { bad.focus(); return; }
  if (welcome.step < WELCOME_STEPS.length - 1) { welcome.step += 1; renderWelcomeStep(); return; }
  const thenTour = document.getElementById("wTour").checked;
  welcomeDialog.close();
  saveWelcome(thenTour);
});

// ---- Guided tour ----
// Seven stops. Only switches tabs; no data is changed. A dialog, so the rest
// of the app (and the vim keys) rest meanwhile.

const TOUR_SEEN_KEY = "draupnir-tour-seen";
const TOUR_STOPS = [
  { tab: "overview", target: "#summaryCards .stat-left", title: "Til overs",
    text: "Det du ventes å ha igjen når måneden er slutt. Under står det som er ført så langt." },
  { tab: "overview", target: "#paydayCards .card", title: "Igjen til neste utbetaling",
    text: "Skriv inn saldoen på kontoen, så trekker appen fra regningene som kommer før neste lønning." },
  { tab: "overview", target: "#fabStack", title: "Kjøp og kvitteringer",
    text: "Ta bilde av en kvittering, velg en fil, eller skriv inn et kjøp med +. Å lese kvitteringer krever en nøkkel i Oppsett." },
  { tab: "month", target: '.tab[data-tab="month"]', title: "Måned",
    text: "Her fører du hva hver post faktisk kostet, og inntektene når de kommer." },
  { tab: "items", target: '.tab[data-tab="items"]', title: "Poster",
    text: "Alle inntekter og utgifter. Legg til nye når som helst. «Alle utgifter, enkelt» viser de største først." },
  { tab: "spar", target: '.tab[data-tab="spar"]', title: "Spar",
    text: "Sparekontoer, sparemål og månedsavslutning." },
  { tab: "settings", target: '.tab[data-tab="settings"]', title: "Oppsett",
    text: "Kontoer, bankimport og synk mellom enheter. Under «Funksjoner» slår du av det du ikke vil bruke." },
];

const tourDialog = document.getElementById("tourDialog");
let tour = null; // { at, tab, scroll }

function tourSeen() {
  try { return localStorage.getItem(TOUR_SEEN_KEY) === "1"; } catch { return false; }
}

function startTour() {
  tour = { at: -1, tab: currentTab, scroll: window.scrollY };
  tourDialog.showModal();
  moveTour(1);
}

// The next stop in that direction that is on the screen
function moveTour(dir) {
  for (let n = tour.at + dir; n >= 0 && n < TOUR_STOPS.length; n += dir) {
    const stop = TOUR_STOPS[n];
    if (currentTab !== stop.tab) setTab(stop.tab);
    const target = document.querySelector(stop.target);
    if (!target?.getClientRects().length) continue;
    tour.at = n;
    showTourStop(stop, target);
    return;
  }
  if (dir > 0) tourDialog.close();
  else if (tour.at >= 0) setTab(TOUR_STOPS[tour.at].tab); // already at the first one
}

function showTourStop(stop, target) {
  if (target.closest(".main")) target.scrollIntoView({ block: "center" });
  const last = tour.at === TOUR_STOPS.length - 1;
  document.getElementById("tourCard").replaceChildren(...[
    el("div", { class: "muted small", text: `${tour.at + 1} av ${TOUR_STOPS.length}` }),
    el("h2", { id: "tourTitle", text: stop.title }),
    el("p", { text: stop.text }),
    el("div", { class: "dialog-actions" },
      last ? null : el("button", { type: "button", class: "btn-ghost", text: "Avslutt", onclick: () => tourDialog.close() }),
      el("span", { class: "spacer" }),
      tour.at ? el("button", { type: "button", class: "btn-ghost", text: "Tilbake", onclick: () => moveTour(-1) }) : null,
      el("button", { type: "button", class: "btn-primary", id: "tourNext", text: last ? "Ferdig" : "Neste", onclick: () => moveTour(1) })),
  ]);
  placeTour();
  document.getElementById("tourNext").focus();
}

// Light up the target, and put the text where it doesn't cover it
function placeTour() {
  const target = tour && document.querySelector(TOUR_STOPS[tour.at]?.target);
  if (!target) return;
  const r = target.getBoundingClientRect();
  const spot = document.getElementById("tourSpot");
  const pad = 6;
  const top = Math.max(4, r.top - pad);
  const left = Math.max(4, r.left - pad);
  const height = Math.min(r.bottom + pad, innerHeight - 4) - top;
  Object.assign(spot.style, { top: `${top}px`, left: `${left}px`,
    width: `${Math.min(r.right + pad, innerWidth - 4) - left}px`, height: `${height}px` });
  const card = document.getElementById("tourCard");
  const below = top + height + 12;
  const above = top - 12 - card.offsetHeight;
  const y = below + card.offsetHeight <= innerHeight - 8 ? below : above >= 8 ? above : innerHeight - card.offsetHeight - 8;
  card.style.top = `${Math.max(8, y)}px`;
}

tourDialog.addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight") { e.preventDefault(); moveTour(1); }
  if (e.key === "ArrowLeft") { e.preventDefault(); moveTour(-1); }
});
tourDialog.addEventListener("close", () => {
  try { localStorage.setItem(TOUR_SEEN_KEY, "1"); } catch { /* offered again */ }
  const { tab, scroll } = tour;
  tour = null;
  setTab(tab);
  window.scrollTo(0, scroll);
});
window.addEventListener("resize", () => { if (tour) placeTour(); });
document.getElementById("tourBtn").addEventListener("click", startTour);
