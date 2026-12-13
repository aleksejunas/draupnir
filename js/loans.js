// Loans and debt: what is owed, the payment, when it's paid off, and what
// paying extra does. The plain functions at the top use only the loan row
// (tests/loans.test.mjs); the card and the dialog below use the page.
//
// A loan row (db.js loans): balance owed at balance_ym (after that month's
// payment), nominal rate in % a year, the last payment in end_ym, a fee per
// payment, and annuity (same payment every month) or serial (same instalment,
// interest on top, so the payment falls).

// ---- Plain logic ----

function loanYm(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function loanMonths(from, to) {
  const [ay, am] = from.split("-").map(Number);
  const [by, bm] = to.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
}

// The payments from the month after balance_ym until the loan is paid:
// [{ ym, interest, principal, fee, payment, balance }]. extra: kr more each
// month, lump: kr paid at once in the first month. Paying extra keeps the
// payment the bank set (annuity) or the instalment (serial), so the loan ends sooner.
function loanSchedule(loan, extra = 0, lump = 0) {
  const n = Math.max(1, loanMonths(loan.balance_ym, loan.end_ym));
  const r = (Number(loan.rate) || 0) / 100 / 12;
  const start = Math.max(0, loan.balance || 0);
  const annuity = r ? (start * r) / (1 - (1 + r) ** -n) : start / n;
  const instalment = start / n;
  const rows = [];
  let balance = start;
  for (let i = 1; balance > 0.5 && i <= 1200; i++) {
    const interest = balance * r;
    let principal = (loan.kind === "serial" ? instalment : annuity - interest) + extra + (i === 1 ? lump : 0);
    principal = Math.min(Math.max(principal, 0), balance);
    balance -= principal;
    rows.push({ ym: loanYm(loan.balance_ym, i), interest, principal, fee: loan.fee || 0, payment: interest + principal + (loan.fee || 0), balance });
  }
  return rows;
}

// The loan as it stands at ym (payments up to and including ym made as planned)
function loanAt(loan, ym) {
  if (ym <= loan.balance_ym) return loan;
  const rows = loanSchedule(loan);
  const done = rows.filter((x) => x.ym <= ym);
  const balance = done.length ? done.at(-1).balance : loan.balance;
  return { ...loan, balance: Math.max(0, Math.round(balance)), balance_ym: ym };
}

// What to show for a loan in month ym: { balance, payment (next), endYm,
// interestLeft, paidDown, paidShare (0–1, needs the original amount), months }
function loanFacts(loan, ym) {
  const now = loanAt(loan, ym);
  const rows = loanSchedule(now);
  const balance = now.balance;
  const paidDown = loan.original ? Math.max(0, loan.original - balance) : null;
  return {
    balance,
    payment: rows.length ? Math.round(rows[0].payment) : 0,
    endYm: rows.length ? rows.at(-1).ym : ym,
    interestLeft: Math.round(rows.reduce((s, x) => s + x.interest, 0)),
    feesLeft: Math.round(rows.reduce((s, x) => s + x.fee, 0)),
    paidDown,
    paidShare: loan.original ? Math.min(1, paidDown / loan.original) : null,
    months: rows.length,
  };
}

// Paying extra from ym on: { endYm, monthsSaved, interestSaved }
function loanExtra(loan, ym, extra = 0, lump = 0) {
  const now = loanAt(loan, ym);
  const base = loanSchedule(now);
  const faster = loanSchedule(now, extra, lump);
  const interest = (rows) => rows.reduce((s, x) => s + x.interest + x.fee, 0);
  return {
    endYm: faster.length ? faster.at(-1).ym : ym,
    monthsSaved: base.length - faster.length,
    interestSaved: Math.round(interest(base) - interest(faster)),
  };
}

// "4,9" or "4.9 %" -> 4.9; nonsense -> NaN; empty -> null
function parseRate(text) {
  const clean = String(text ?? "").replace(/\s|%/g, "").replace(",", ".");
  if (clean === "") return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 && n < 100 ? n : NaN;
}

// ---- The card in Spar, and the dialog ----

const fmtRate = (rate) => Number(rate || 0).toLocaleString("nb-NO", { maximumFractionDigits: 2 });
// 69 -> "5 år og 9 mnd"
function yearsMonths(n) {
  const y = Math.floor(n / 12);
  const m = n % 12;
  return [y ? `${y} år` : "", m ? `${m} mnd` : ""].filter(Boolean).join(" og ") || "0 mnd";
}

function renderLoans() {
  const box = document.getElementById("loanList");
  const ym = todayYm();
  const loans = Store.loans();
  if (!loans.length) {
    box.replaceChildren(el("p", { class: "muted small", text:
      "Ingen lån lagt inn. Legg inn boliglån, billån eller studielån, så ser du restgjelden, når de er nedbetalt, og hva det gir å betale ekstra." }));
    return;
  }
  const sorters = [["name", "Navn", (x, y) => byName(x.loan, y.loan)], ["debt", "Mest gjeld", byAmountDesc((x) => x.f.balance)]];
  const facts = sortedBy("loans", loans.map((loan) => ({ loan, f: loanFacts(loan, ym) })), sorters);
  box.replaceChildren(...[facts.length > 1 ? sortToggle("loans", sorters) : null, ...facts.map(({ loan, f }) => {
    const item = loan.item_id && Store.item(loan.item_id);
    // The bill the loan is drawn as, at another amount than the payment
    const off = item && f.payment && Math.abs(item.amount - f.payment) > Math.max(10, f.payment * 0.01);
    return el("div", { class: "goal-row loan-row", "data-nav": `loan:${loan.id}` },
      el("button", { type: "button", class: "goal-main item-main", onclick: () => openLoanDialog(loan) },
        el("div", { class: "row-name", text: loan.name }),
        el("div", { class: "row-meta", text: [`${loan.balance_ym < ym && f.balance ? "≈ " : ""}${kr(f.balance)} igjen`, `${fmtRate(loan.rate)} %`,
          f.payment ? `${kr(f.payment)}/mnd` : "", f.balance ? `nedbetalt ${monthShort(f.endYm)}` : "nedbetalt"].filter(Boolean).join(" · ") }),
        f.paidShare !== null ? el("div", { class: "row-meta", text: `${kr(f.paidDown)} betalt ned av ${kr(loan.original)} (${Math.round(f.paidShare * 100)} %)` }) : null),
      f.paidShare !== null ? el("div", { class: "goal-track" }, el("div", { style: `width:${f.paidShare * 100}%` })) : null,
      off ? el("button", { type: "button", class: "btn-ghost small-btn goal-pace", text: `Sett ${item.name} til ${kr(f.payment)}`,
        title: `Regningsposten er ${kr(item.amount)}, men terminbeløpet er ${kr(f.payment)}`,
        onclick: () => {
          Store.saveItem({ ...item, amount: f.payment });
          showToast(`${item.name}: ${kr(f.payment)}`, () => undoSteps(1));
          render();
        } }) : null);
  }), loans.length > 1 ? el("div", { class: "loan-total" }, el("span", { text: "Gjeld i alt" }),
    el("strong", { text: kr(facts.reduce((s, x) => s + x.f.balance, 0)) })) : null].filter(Boolean));
}

let editingLoan = null;

function openLoanDialog(loan) {
  editingLoan = loan;
  const ym = todayYm();
  const now = loan ? loanAt(loan, ym) : null; // the balance as it stands now
  document.getElementById("loanDialogTitle").textContent = loan ? "Rediger lån" : "Nytt lån";
  document.getElementById("lName").value = loan?.name || "";
  document.getElementById("lBalance").value = now ? String(now.balance) : "";
  document.getElementById("lRate").value = loan ? fmtRate(loan.rate) : "";
  document.getElementById("lEnd").value = loan?.end_ym || "";
  document.getElementById("lKind").value = loan?.kind || "annuity";
  document.getElementById("lFee").value = loan?.fee ? String(loan.fee) : "";
  document.getElementById("lOriginal").value = loan?.original ? String(loan.original) : "";
  document.getElementById("lExtra").value = "";
  document.getElementById("lLump").value = "";
  const items = Store.items().filter((it) => it.kind === "expense" && itemMode(it) !== "spending" && !isHiddenPrivate(it) && !isArchived(it))
    .sort((a, b) => a.name.localeCompare(b.name, "nb"));
  const itemSel = document.getElementById("lItem");
  itemSel.replaceChildren(el("option", { value: "", text: "Ingen" }), el("option", { value: "new", text: "Ny regningspost med terminbeløpet" }),
    ...items.map((it) => el("option", { value: it.id, text: `${it.name} (${kr(it.amount)})` })));
  itemSel.value = loan?.item_id && items.some((it) => it.id === loan.item_id) ? loan.item_id : "";
  const people = Store.people();
  const personSel = document.getElementById("lPerson");
  personSel.replaceChildren(el("option", { value: "", text: "Felles" }), ...people.map((p) => el("option", { value: p.id, text: p.name })));
  personSel.value = loan?.person_id || "";
  document.getElementById("loanPersonField").hidden = !people.length;
  document.getElementById("deleteLoanBtn").hidden = !loan;
  updateLoanFacts();
  document.getElementById("loanDialog").showModal();
  if (!loan) document.getElementById("lName").focus();
}

function readLoanForm() {
  const v = (id) => document.getElementById(id).value;
  return {
    ...(editingLoan || { sort: Store.loans().length }),
    name: v("lName"), balance: parseAmount(v("lBalance")), rate: parseRate(v("lRate")), end_ym: v("lEnd") || null,
    kind: v("lKind"), fee: parseAmount(v("lFee")) ?? 0, original: parseAmount(v("lOriginal")), item_id: v("lItem") || null,
    person_id: v("lPerson") || null, balance_ym: todayYm(),
  };
}

// What is wrong with the form, or ""
function loanProblem(l) {
  if (!(l.balance > 0)) return "Skriv inn restgjelden.";
  if (l.rate === null || Number.isNaN(l.rate)) return "Skriv inn renten, for eksempel 5,2.";
  if (!l.end_ym || l.end_ym <= l.balance_ym) return "Velg når lånet er nedbetalt (en måned etter denne).";
  if (Number.isNaN(l.fee) || Number.isNaN(l.original)) return "Gebyr og opprinnelig lån må være tall.";
  return "";
}

function updateLoanFacts() {
  const l = readLoanForm();
  const box = document.getElementById("loanFacts");
  const extraText = document.getElementById("loanExtraText");
  const problem = loanProblem(l);
  document.getElementById("loanExtraBox").hidden = !!problem;
  if (problem) { box.replaceChildren(el("p", { class: "muted small", text: problem })); return; }
  const f = loanFacts(l, l.balance_ym);
  const rows = loanSchedule(l);
  box.replaceChildren(el("p", { class: "hint", text: [
    l.kind === "serial" ? `Første termin ${kr(f.payment)}, siste ${kr(Math.round(rows.at(-1).payment))}` : `Terminbeløp ${kr(f.payment)}${l.fee ? " med gebyr" : ""}`,
    `nedbetalt ${monthShort(f.endYm)} (${yearsMonths(f.months)})`,
    `renter${l.fee ? " og gebyrer" : ""} resten av tiden: ${kr(f.interestLeft + f.feesLeft)}`,
  ].join(" · ") }));
  const extra = parseAmount(document.getElementById("lExtra").value) || 0;
  const lump = parseAmount(document.getElementById("lLump").value) || 0;
  if (!(extra > 0) && !(lump > 0)) { extraText.textContent = "Skriv et beløp, så ser du hvor mye tidligere lånet blir nedbetalt, og hva du sparer i renter."; return; }
  const x = loanExtra(l, l.balance_ym, Math.max(0, extra), Math.max(0, lump));
  extraText.textContent = x.monthsSaved > 0
    ? `Nedbetalt ${monthShort(x.endYm)}, ${yearsMonths(x.monthsSaved)} tidligere. Du sparer ${kr(x.interestSaved)} i renter${l.fee ? " og gebyrer" : ""}.`
    : `Du sparer ${kr(x.interestSaved)} i renter, men lånet blir ikke nedbetalt en hel måned tidligere.`;
}

function initLoans() {
  const dialog = document.getElementById("loanDialog");
  document.getElementById("addLoanBtn").addEventListener("click", () => openLoanDialog(null));
  document.getElementById("cancelLoanBtn").addEventListener("click", () => dialog.close());
  for (const id of ["lBalance", "lRate", "lEnd", "lKind", "lFee", "lOriginal", "lExtra", "lLump"]) {
    document.getElementById(id).addEventListener("input", updateLoanFacts);
  }
  document.getElementById("loanForm").addEventListener("submit", (e) => {
    const l = readLoanForm();
    const problem = !l.name.trim() ? "Gi lånet et navn." : loanProblem(l);
    if (problem) {
      e.preventDefault();
      document.getElementById("loanFacts").replaceChildren(el("p", { class: "invoice-error", text: problem }));
      return;
    }
    Store.batch(editingLoan ? `Endret lån «${l.name.trim()}»` : `Nytt lån «${l.name.trim()}»`, () => {
      if (l.item_id === "new") {
        l.item_id = Store.saveItem({ kind: "expense", name: l.name.trim(), category: "Lån", type: l.kind === "serial" ? "variable" : "fixed",
          frequency: 1, amount: loanFacts(l, l.balance_ym).payment, mode: "bill", pay_method: "autotrekk", person_id: l.person_id,
          sort: Store.items().length });
      }
      Store.saveLoan(l);
    });
    render();
  });
  document.getElementById("deleteLoanBtn").addEventListener("click", () => {
    const l = editingLoan;
    dialog.close();
    Store.deleteLoan(l.id);
    showToast(`Slettet lån «${l.name}»`, () => undoSteps(1));
    render();
  });
}
