// Budget PWA: rendering and event handling.

// A part left out with `cond ? el(...) : null` is skipped, not written as the
// word «null»: replaceChildren, append and prepend take null as text
for (const name of ["replaceChildren", "append", "prepend"]) {
  const orig = Element.prototype[name];
  Element.prototype[name] = function (...nodes) {
    return orig.apply(this, nodes.filter((n) => n !== null && n !== undefined && n !== false));
  };
}

const MONTH_NAMES = ["januar", "februar", "mars", "april", "mai", "juni", "juli",
  "august", "september", "oktober", "november", "desember"];
const FREQ_LABEL = { 1: "hver måned", 3: "hvert kvartal", 12: "hvert år" };
const WEEKDAYS = ["søndag", "mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag"];

function freqLabel(item) {
  if (item.once_date) return "én gang";
  if (item.interval_days === 7) return "hver uke";
  if (item.interval_days === 14) return "annenhver uke";
  return FREQ_LABEL[item.frequency] || "";
}
// Vivid palette, picked per category by a stable hash of its name
const CATEGORY_COLORS = ["#e0306c", "#13a593", "#7a4fd9", "#e8641c", "#3d6ce0",
  "#7fae1f", "#c43fb5", "#1a9ec2", "#e0a400", "#d94a4a"];
const NO_CATEGORY = "Uten kategori";

const numberFormat = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 });
const kr = (n) => `${numberFormat.format(n)} kr`;

const PERSON_COLORS = ["#e0306c", "#13a593", "#7a4fd9", "#e8641c", "#3d6ce0", "#e0a400"];
const SHARED_COLOR = "#8e8a96";

let currentTab = localStorage.getItem("draupnir-tab") || "overview";
// 'all' | 'shared' | a person id
let personFilter = localStorage.getItem("draupnir-person") || "all";
let viewYm = ymOf(new Date());
let pendingRender = false;
let focusNextMissing = null; // index in the missing list to focus after saving
const expandedCategories = new Set();

// ---- Helpers ----

function ymOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function shiftYm(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  return ymOf(new Date(y, m - 1 + delta, 1));
}
function monthStarted(ym) {
  return ym <= ymOf(new Date());
}
function monthTitle(ym) {
  const [y, m] = ym.split("-").map(Number);
  const name = MONTH_NAMES[m - 1];
  return `${name[0].toUpperCase()}${name.slice(1)} ${y}`;
}

function monthShort(ym) {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTH_NAMES[m - 1].slice(0, 3)}. ${y}`;
}
function todayYm() {
  return ymOf(new Date());
}

// Price per payment in a given month: the latest price change on or before it
// Kroner per payment that month. An item in a foreign currency is converted
// with today's rate and the bank's markup (fx.js)
function amountAt(item, ym) {
  if (item.members) return monthly(item, ym);
  const amount = amountAtFx(item, ym);
  return item.currency ? toNok(item.currency, amount) : amount;
}
// The same in the item's own currency (kroner for most items)
function amountAtFx(item, ym) {
  let amount = item.amount;
  for (const c of Store.priceChangesFor(item.id)) {
    if (c.from_ym <= ym) amount = c.amount;
    else break;
  }
  return amount;
}
// An amount in the item's currency, as text: «129 kr» or «$20»
function money(item, amount) {
  return item?.currency ? fxText(item.currency, amount) : kr(amount);
}
function nextPriceChange(item, ym = todayYm()) {
  return Store.priceChangesFor(item.id).find((c) => c.from_ym > ym) || null;
}
// Budget for one month. Weekly/biweekly items count the payments that
// actually fall in that month (a biweekly income has 2 or 3)
function monthly(item, ym = todayYm()) {
  if (item.members) return item.members.reduce((s, m) => s + monthly(m, ym), 0);
  if (!activeIn(item, ym)) return 0;
  if (item.interval_days) {
    if (!item.anchor_date) return averageMonthly(item);
    return amountAt(item, ym) * paymentDays(item, ym).length;
  }
  return Math.round(amountAt(item, ym) / (item.frequency || 1)) + carriedInto(ym, item.id);
}

// Unused budget taken along from the month before at the month close (spar.js):
// setting carry:<ym> = { itemId: kr }, extra budget for that month only
function carriedInto(ym, itemId) {
  return Store.setting(`carry:${ym}`)?.[itemId] || 0;
}
// Typical month, for overviews that aren't about one specific month
function averageMonthly(item, ym = todayYm()) {
  if (item.once_date) return 0;
  if (!item.interval_days || item.members) return monthly(item, ym);
  if (!activeIn(item, ym)) return 0;
  return Math.round((amountAt(item, ym) * 365.25) / item.interval_days / 12);
}

// The month the user started with the app (synced). Earlier months are left
// out of the year and the month close: fixed items would count there while
// nothing was entered. null = not chosen, every month counts.
function startYm() {
  return Store.setting("start_ym");
}
function beforeStart(ym) {
  const start = startYm();
  return !!start && ym < start;
}
function setStartYm(ym) {
  const label = ym ? `Startet i ${monthShort(ym)}` : "Fjernet startmåneden";
  Store.setSetting("start_ym", ym || null, label);
  showToast(label, () => undoSteps(1));
  render();
}

// Does the item count in this month? One-offs only in their own month, and
// nothing after the last month of a cancelled item
function activeIn(item, ym) {
  if (item.members) return true;
  if (item.end_ym && ym > item.end_ym) return false;
  if (item.once_date) return item.once_date.slice(0, 7) === ym;
  return true;
}
function monthItems(ym) {
  return filteredItems().filter((it) => activeIn(it, ym));
}

// Days of the month an interval item is paid, counted from its anchor date
function paymentDays(item, ym) {
  if (!item.interval_days || !item.anchor_date) return [];
  const [y, m] = ym.split("-").map(Number);
  const anchor = new Date(`${item.anchor_date}T12:00:00`);
  const first = new Date(y, m - 1, 1, 12);
  const step = item.interval_days;
  const d = new Date(anchor);
  d.setDate(anchor.getDate() + Math.ceil(Math.round((first - anchor) / 86400000) / step) * step);
  const days = [];
  while (d.getFullYear() === y && d.getMonth() === m - 1) {
    days.push(d.getDate());
    d.setDate(d.getDate() + step);
  }
  return days;
}
// Actual amount for a month: entered value, else the budget for fixed items,
// else null (a variable item nobody has filled in yet)
function actualOf(item, acts, ym) {
  if (item.members) {
    return item.members.reduce((s, m) => s + (actualOf(m, acts, ym) ?? monthly(m, ym)), 0);
  }
  if (item.interval_days && item.anchor_date) {
    // Sum of the payments entered so far; fixed ones count their set amount
    const entered = acts.payments?.get(item.id);
    let sum = 0;
    let known = false;
    for (const day of paymentDays(item, ym)) {
      const v = entered?.get(day);
      if (v !== undefined && v !== null) { sum += v; known = true; }
      else if (item.type === "fixed") { sum += amountAt(item, ym); known = true; }
    }
    return known || !paymentDays(item, ym).length ? sum : null;
  }
  if (acts.has(item.id)) return acts.get(item.id);
  return item.type === "fixed" ? monthly(item, ym) : null;
}

// ---- Privacy ----
// Which person uses this device (stored per device). Private items belonging to
// someone else are shown only as one summed line per person and kind, so the
// household totals still add up. This is discretion, not security: the shared
// database file still contains every item.
let me = localStorage.getItem("draupnir-me") || "";

function isHiddenPrivate(it) {
  // Sealed (seal.js): someone else's, or this person's on a device without the key
  return (!!it.private && !!it.person_id && it.person_id !== me) || !!it.sealed;
}

// Purchases from a bank account shared as «private» (bank.js): others see
// them only summed, per item and month
function isHiddenPurchase(p) {
  return !!p.private_person && p.private_person !== me;
}
// Ids of the items that are someone else's private ones
function hiddenItemIds() {
  return new Set(Store.items().filter(isHiddenPrivate).map((it) => it.id));
}
// A purchase the others shouldn't see: on someone else's private item, or
// from an account someone else has shared as «private»
function purchaseHidden(p, hidden = hiddenItemIds()) {
  return isHiddenPurchase(p) || hidden.has(p.item_id) || !!p.sealed;
}
// Invoices on someone else's private items are left out everywhere
// Invoices on items that are there: not someone else's private ones, and not
// on a deleted item (that one's invoices can be read in again on another)
function visibleInvoices() {
  const hidden = hiddenItemIds();
  const live = new Set(Store.items().map((it) => it.id));
  return Store.invoices().filter((r) => live.has(r.item_id) && !hidden.has(r.item_id));
}
// The items someone may choose or be offered (bank import, rules): not someone else's private ones
// ---- Sorting a list: «Sorter: Navn | Beløp» ----
// The choice is per device (localStorage draupnir-sort:<list>). `sorters` is
// [[value, label, compare]]; the first is the default. A compare puts what is
// unknown (null) last.
function sortChoice(key, sorters) {
  const v = localStorage.getItem(`draupnir-sort:${key}`);
  return sorters.find(([value]) => value === v) || sorters[0];
}
function sortedBy(key, list, sorters) {
  return [...list].sort(sortChoice(key, sorters)[2]);
}
function sortToggle(key, sorters) {
  const current = sortChoice(key, sorters)[0];
  return el("div", { class: "sort-toggle", role: "group", "aria-label": "Sorter" },
    el("span", { class: "muted small", text: "Sorter:" }),
    ...sorters.map(([value, label]) => el("button", { type: "button", class: `sort-btn${value === current ? " is-on" : ""}`,
      "aria-pressed": value === current ? "true" : "false", text: label,
      onclick: () => { localStorage.setItem(`draupnir-sort:${key}`, value); render(); } })));
}
// Largest first, unknown last
function byAmountDesc(get) {
  return (a, b) => {
    const x = get(a), y = get(b);
    if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1;
    if (y === null || y === undefined) return -1;
    return y - x;
  };
}

// Items as options grouped by category (in Store.items() order: categories
// and names in Norwegian order)
function itemOptgroups(items, text = (it) => it.name) {
  return [...groupBy(items, (it) => it.category || NO_CATEGORY)].map(([cat, list]) => el("optgroup", { label: cat },
    ...list.map((it) => el("option", { value: it.id, text: text(it) }))));
}

function choosableItems() {
  return Store.items().filter((it) => !isHiddenPrivate(it));
}

function budgetItems() {
  const items = Store.items();
  const visible = items.filter((it) => !isHiddenPrivate(it));
  for (const [key, members] of groupBy(items.filter(isHiddenPrivate), (it) => `${it.person_id}|${it.kind}`)) {
    const [personId, kind] = key.split("|");
    visible.push({
      id: `private:${key}`, kind, name: `Privat – ${personName(personId)}`,
      category: "Privat", subcategory: "", type: "fixed", frequency: 1, amount: 0,
      person_id: personId, members, synthetic: true,
    });
  }
  return visible;
}

function privateTag(item) {
  return item.private && !item.synthetic
    ? el("span", { class: "private-tag", title: "Bare synlig for eieren", text: "🔒 privat" })
    : null;
}

// ---- Due dates ----

function daysInMonth(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}
// Paid this month? Monthly items always; quarterly/yearly by due_month
// (null when that month isn't set)
function paidInMonth(item, ym) {
  if (!activeIn(item, ym)) return false;
  if (item.once_date) return true;
  if (item.interval_days) return item.anchor_date ? paymentDays(item, ym).length > 0 : null;
  const f = item.frequency || 1;
  if (f === 1) return true;
  if (!item.due_month) return null;
  return (((Number(ym.slice(5)) - item.due_month) % f) + f) % f === 0;
}
function dueDayIn(item, ym) {
  return Math.min(item.due_day, daysInMonth(ym));
}
function dueLabel(item) {
  const verb = item.kind === "income" ? "utbetales" : "trekkes"; // money in vs. out
  if (item.once_date) return `${verb} ${Number(item.once_date.slice(8))}. ${monthShort(item.once_date.slice(0, 7))}`;
  if (item.interval_days && item.anchor_date) {
    const weekday = WEEKDAYS[new Date(`${item.anchor_date}T12:00:00`).getDay()];
    return `${item.interval_days === 14 ? "annenhver" : "hver"} ${weekday}`;
  }
  if (!item.due_day) return "";
  const day = item.due_day >= 31 ? "siste dag" : `${item.due_day}.`;
  const f = item.frequency || 1;
  if (f === 1 || !item.due_month) return `${verb} ${day}`;
  const months = [];
  for (let m = item.due_month; months.length < 12 / f; m = ((m - 1 + f) % 12) + 1) {
    months.push(MONTH_NAMES[m - 1].slice(0, 3));
  }
  return `${verb} ${day} ${months.join("/")}`;
}

// Payments of one item in a month: [{ day, amount, estimate }]. Uses the
// entered amount when there is one; estimate = variable and not entered yet.
// Items without a date give [] (see paidInMonth for whether they're paid).
function occurrencesInMonth(it, ym, acts) {
  if (it.members || !activeIn(it, ym)) return [];
  if (it.interval_days) {
    const entered = acts.payments.get(it.id);
    return paymentDays(it, ym).map((day) => {
      const v = entered?.get(day);
      const has = v !== undefined && v !== null;
      return { day, amount: has ? v : amountAt(it, ym), estimate: it.type === "variable" && !has };
    });
  }
  let day;
  // An invoice due this month gives the day: the parts of one invoice are
  // drawn together, whatever day each item had before
  const invoiced = invoiceDueDays().get(`${it.id}|${ym}`);
  if (it.once_date) day = Number(it.once_date.slice(8));
  else if (invoiced) day = invoiced;
  else if (it.due_day && paidInMonth(it, ym)) day = dueDayIn(it, ym);
  else return [];
  // Cash flow: the full payment in its month; the entered amount if there is one
  const entered = (it.frequency || 1) === 1 && acts.has(it.id) ? acts.get(it.id) : null;
  return [{ day, amount: entered ?? amountAt(it, ym), estimate: it.type === "variable" && entered === null }];
}

// item|ym -> the day an invoice of the item is drawn in that month. The parts
// of one invoice go together: on its due date, or when it has none (an
// AvtaleGiro overview), on the day one of its items has
function invoiceDueDays() {
  return Store.cached("invoiceDueDays", () => {
    const groups = new Map();
    for (const r of Store.invoices()) {
      const key = r.doc || r.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const out = new Map();
    for (const parts of groups.values()) {
      const dues = parts.filter((r) => r.due).map((r) => r.due).sort();
      const itemDays = parts.map((r) => Store.item(r.item_id)?.due_day).filter(Boolean).sort((a, b) => a - b);
      const ym = dues[0]?.slice(0, 7) || parts[0].ym;
      const day = dues[0] ? Number(dues[0].slice(8)) : itemDays[0];
      if (!ym || !day) continue;
      for (const r of parts) {
        const key = `${r.item_id}|${ym}`;
        if (!out.has(key) || day < out.get(key)) out.set(key, Math.min(day, daysInMonth(ym)));
      }
    }
    return out;
  });
}

// "3 utbetalinger: 2., 16. og 30."
function payDate(ym, day) {
  return `${ym}-${String(day).padStart(2, "0")}`;
}
// Has this payment day come (so the amount can be entered)?
function dayHasCome(ym, day) {
  const now = todayYm();
  return ym < now || (ym === now && day <= new Date().getDate());
}
// "i dag, mandag 30. nov." / "mandag 16. nov."
function payDayLabel(ym, day) {
  const date = payDate(ym, day);
  const today = isoDate(new Date());
  const rel = date === today ? "i dag, " : date === addDays(today, -1) ? "i går, " : "";
  return `${rel}${weekdayOf(ym, day)} ${day}. ${MONTH_NAMES[Number(ym.slice(5)) - 1].slice(0, 3)}.`;
}
function weekdayOf(ym, day) {
  return WEEKDAYS[new Date(`${payDate(ym, day)}T12:00:00`).getDay()];
}

function paydaysLabel(item, ym) {
  const days = paymentDays(item, ym);
  if (!days.length) return "";
  const list = days.map((d) => `${d}.`);
  const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} og ${list.at(-1)}` : list[0];
  return `${days.length} ${days.length === 1 ? "utbetaling" : "utbetalinger"}: ${joined}`;
}

// decimals: keep øre/cents (amounts in a foreign currency, e.g. 21,99)
function parseAmount(text, decimals = false) {
  const clean = String(text).replace(/\s|kr|[$€£]|usd|eur|gbp|sek|dkk/gi, "").replace(",", ".");
  if (clean === "") return null;
  const n = Number(clean);
  if (!Number.isFinite(n)) return NaN;
  return decimals ? Math.round(n * 100) / 100 : Math.round(n);
}

function categoryColor(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return CATEGORY_COLORS[h % CATEGORY_COLORS.length];
}

function groupBy(list, keyFn) {
  const groups = new Map();
  for (const x of list) {
    const k = keyFn(x);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  return groups;
}

// Small DOM builder – user text always goes in as textContent
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "style") node.style.cssText = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(c));
  }
  addTooltip(node);
  return node;
}
// A button that deletes asks first: the first tap turns it into a red
// «Slett …?», a second tap within a few seconds does it
function confirmTap(btn, question, action) {
  if (btn.dataset.armed) { clearTimeout(Number(btn.dataset.armed)); action(); return; }
  const before = { text: btn.textContent, cls: btn.className };
  btn.textContent = question;
  btn.classList.add("confirm-armed");
  btn.dataset.armed = String(setTimeout(() => {
    delete btn.dataset.armed;
    btn.textContent = before.text;
    btn.className = before.cls;
  }, 4000));
}
// Buttons that show only a symbol («×», «↻») say what they do on hover: the
// title comes from their aria-label
function addTooltip(node) {
  if (node.tagName === "BUTTON" && !node.title && node.getAttribute("aria-label")) node.title = node.getAttribute("aria-label");
}
document.querySelectorAll("button[aria-label]").forEach(addTooltip);

function itemClass(item) {
  if (item.kind === "income") return item.type === "variable" ? "is-variable" : "is-income";
  return item.type === "variable" ? "is-variable" : "is-fixed";
}

// ---- People ----

function personColor(id) {
  if (!id) return SHARED_COLOR;
  const i = Store.people().findIndex((p) => p.id === id);
  return i < 0 ? SHARED_COLOR : PERSON_COLORS[i % PERSON_COLORS.length];
}
function personName(id) {
  return Store.people().find((p) => p.id === id)?.name || "Felles";
}
function personTag(item) {
  if (!Store.people().length) return null;
  return el("span", {
    class: "person-tag",
    style: `--person:${personColor(item.person_id)}`,
    text: personName(item.person_id),
  });
}

function filteredItems() {
  const items = budgetItems();
  if (personFilter === "all") return items;
  if (personFilter === "shared") return items.filter((it) => !it.person_id);
  return items.filter((it) => it.person_id === personFilter);
}

function setPersonFilter(value) {
  personFilter = value;
  localStorage.setItem("draupnir-person", value);
  render();
}

function renderPersonFilter() {
  const people = Store.people();
  const bar = document.getElementById("personFilter");
  if (personFilter !== "all" && personFilter !== "shared" && !people.some((p) => p.id === personFilter)) {
    personFilter = "all";
  }
  bar.hidden = people.length === 0;
  if (bar.hidden) return;
  const chip = (value, label, color) => el("button", {
    type: "button",
    class: `chip${personFilter === value ? " active" : ""}`,
    style: color ? `--person:${color}` : null,
    onclick: () => setPersonFilter(value),
  }, label);
  bar.replaceChildren(
    chip("all", "Alle"),
    ...people.map((p) => chip(p.id, p.name, personColor(p.id))),
    chip("shared", "Felles", SHARED_COLOR),
  );
}

function renderPeopleSummary(items, acts, started) {
  const card = document.getElementById("peopleCard");
  const people = Store.people();
  card.hidden = personFilter !== "all" || people.length === 0;
  if (card.hidden) return;
  const value = (it) => (viewYm === todayYm() ? forecastOf(it, acts, viewYm) : started ? actualOf(it, acts, viewYm) ?? 0 : monthly(it, viewYm));
  const rows = [...people.map((p) => [p.id, p.name]), [null, "Felles"]].map(([id, name]) => {
    const own = items.filter((it) => (it.person_id || null) === id);
    const income = own.filter((it) => it.kind === "income").reduce((s, it) => s + value(it), 0);
    const expense = own.filter((it) => it.kind === "expense").reduce((s, it) => s + value(it), 0);
    if (id === null && !own.length) return null;
    const net = income - expense;
    return el("button", {
      type: "button", class: "person-row", style: `--person:${personColor(id)}`, "data-nav": `person:${id || "shared"}`,
      onclick: () => setPersonFilter(id || "shared"),
    },
      el("span", { class: "person-name", text: name }),
      el("span", { class: "person-figures" },
        el("span", { class: "pos", text: `+${kr(income)}` }),
        el("span", { class: "neg", text: `−${kr(expense)}` }),
        el("strong", { class: net >= 0 ? "good-text" : "bad-text", text: kr(net) })));
  });
  document.getElementById("peopleSummary").replaceChildren(...rows.filter(Boolean));
}

function renderPeopleSettings() {
  const people = Store.people();
  if (me && !people.some((p) => p.id === me)) me = "";
  const meSelect = document.getElementById("meSelect");
  document.getElementById("meField").hidden = people.length === 0;
  meSelect.replaceChildren(
    el("option", { value: "", text: "Ikke valgt" }),
    ...people.map((p) => el("option", { value: p.id, text: p.name })));
  meSelect.value = me;
  document.getElementById("peopleList").replaceChildren(...people.map((p) =>
    el("div", { class: "person-chip", style: `--person:${personColor(p.id)}` },
      el("button", {
        type: "button", class: "person-chip-name", text: p.name, title: "Gi nytt navn",
        onclick: () => {
          const name = prompt("Nytt navn", p.name)?.trim();
          if (name) { Store.savePerson({ ...p, name }); render(); }
        },
      }),
      el("button", {
        type: "button", class: "person-chip-remove", "aria-label": `Fjern ${p.name}`, text: "×",
        onclick: () => {
          if (confirm(`Fjerne ${p.name}? Postene til ${p.name} blir felles.`)) {
            Store.deletePerson(p.id);
            render();
          }
        },
      }))));
}

function totals(items, acts, ym) {
  const t = { incomeBudget: 0, expenseBudget: 0, incomeActual: 0, expenseActual: 0 };
  for (const it of items) {
    const budget = monthly(it, ym);
    const actual = actualOf(it, acts, ym) ?? 0;
    if (it.kind === "income") {
      t.incomeBudget += budget;
      t.incomeActual += actual;
    } else {
      t.expenseBudget += budget;
      t.expenseActual += actual;
    }
  }
  return t;
}

// What the current month is expected to end on: the entered amount, else the
// budget. Spending counts at least its budget, as more will be bought.
function forecastOf(item, acts, ym) {
  if (item.members) return item.members.reduce((s, m) => s + forecastOf(m, acts, ym), 0);
  if (item.interval_days && item.anchor_date) return occurrencesInMonth(item, ym, acts).reduce((s, o) => s + o.amount, 0);
  const entered = acts.has(item.id) ? acts.get(item.id) : null;
  if (itemMode(item) === "spending") return Math.max(entered ?? 0, monthly(item, ym));
  return entered ?? monthly(item, ym);
}
function forecast(items, acts, ym) {
  const sum = (kind) => items.filter((it) => it.kind === kind).reduce((s, it) => s + forecastOf(it, acts, ym), 0);
  const income = sum("income");
  const expense = sum("expense");
  return { income, expense, left: income - expense };
}

// ---- Price changes ----

function percent(from, to) {
  if (!from) return "";
  const p = Math.round(((to - from) / from) * 100);
  return ` (${p > 0 ? "+" : ""}${p} %)`;
}

// A higher price is bad news, a higher income is good news
function changeTone(item, from, to) {
  return (to > from) === (item.kind === "income") ? "good" : "bad";
}

// Upcoming change on an item row, e.g. "↑ 149 kr fra jan. 2027"
function priceBadge(item) {
  const next = nextPriceChange(item);
  if (!next) return null;
  const current = amountAt(item, todayYm());
  const up = next.amount > current;
  return el("span", {
    class: `price-badge ${changeTone(item, current, next.amount)}`,
    title: item.kind === "income" ? "Planlagt endring i beløp" : "Planlagt prisendring",
    text: `${up ? "↑" : "↓"} ${kr(next.amount)} fra ${monthShort(next.from_ym)}`,
  });
}

// Every change with the price before it, for the overview card
function priceChangeRows(items) {
  const rows = [];
  for (const it of items) {
    let previous = it.amount;
    const nok = (a) => (it.currency ? toNok(it.currency, a) : a);
    for (const c of Store.priceChangesFor(it.id)) {
      const diff = nok(c.amount) - nok(previous);
      rows.push({ item: it, change: c, from: previous, to: c.amount,
        perMonth: it.interval_days
          ? Math.round((diff * 365.25) / it.interval_days / 12)
          : Math.round(diff / (it.frequency || 1)) });
      previous = c.amount;
    }
  }
  return rows;
}

function renderPriceChanges(items) {
  const box = document.getElementById("priceChanges");
  const now = todayYm();
  const yearAgo = shiftYm(now, -12);
  const all = priceChangeRows(items);
  const rows = all.filter((r) => r.item.kind !== "income");
  const income = all.filter((r) => r.item.kind === "income" && r.change.from_ym > yearAgo)
    .sort((a, b) => b.change.from_ym.localeCompare(a.change.from_ym));
  const upcoming = rows.filter((r) => r.change.from_ym > now)
    .sort((a, b) => a.change.from_ym.localeCompare(b.change.from_ym));
  const recent = rows.filter((r) => r.change.from_ym <= now && r.change.from_ym > yearAgo)
    .sort((a, b) => b.change.from_ym.localeCompare(a.change.from_ym));
  if (!upcoming.length && !recent.length && !income.length) {
    box.replaceChildren(el("p", { class: "muted small", text:
      "Ingen prisendringer registrert. Får du varsel om ny pris, åpner du posten og legger den inn under «Prisendringer»." }));
    return;
  }
  const sum = (list) => list.reduce((s, r) => s + r.perMonth, 0);
  const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${kr(Math.abs(n))}`;
  const row = (r) => el("button", {
    type: "button",
    class: `price-row ${changeTone(r.item, r.from, r.to)}`,
    "data-nav": `price:${r.change.id}`, "data-item": r.item.id,
    onclick: () => openItemDialog(r.item),
  },
    el("div", { class: "row-text" },
      el("div", { class: "row-name", text: r.item.name }),
      el("div", { class: "row-meta", text: `${money(r.item, r.from)} → ${money(r.item, r.to)}${percent(r.from, r.to)} · fra ${monthShort(r.change.from_ym)}` })),
    el("div", { class: "row-amount", text: `${signed(r.perMonth)}/mnd` }));
  const parts = [];
  if (upcoming.length) {
    parts.push(el("div", { class: "price-head" },
      el("span", { text: "Kommer" }), el("strong", { text: `${signed(sum(upcoming))}/mnd` })));
    parts.push(...upcoming.map(row));
  }
  if (recent.length) {
    parts.push(el("div", { class: "price-head" },
      el("span", { text: "Siste 12 måneder" }), el("strong", { text: `${signed(sum(recent))}/mnd` })));
    parts.push(...recent.map(row));
  }
  // Raises and other income changes, kept apart from the price changes
  if (income.length) {
    parts.push(el("div", { class: "price-head" },
      el("span", { text: "Endringer i inntekt" }), el("strong", { text: `${signed(sum(income))}/mnd` })));
    parts.push(...income.map(row));
  }
  box.replaceChildren(...parts);
}

// Price change editor inside the item dialog (only for saved items)
function renderPriceEditor() {
  const section = document.getElementById("priceSection");
  section.hidden = !editingId;
  if (!editingId) return;
  const item = { ...Store.item(editingId), kind: segValue("kindSeg") };
  const income = item.kind === "income";
  document.getElementById("priceTitle").textContent = income ? "Endringer i beløp" : "Prisendringer";
  document.getElementById("priceIntro").textContent = income
    ? "Får du lønnsøkning eller nytt beløp fra en dato? Legg det inn her. Budsjettet bruker det nye beløpet fra og med den måneden."
    : "Fikk du varsel om ny pris? Legg den inn her. Budsjettet bruker den nye prisen fra og med den måneden.";
  const pcAmount = document.getElementById("pcAmount");
  pcAmount.placeholder = income ? "Nytt beløp" : "Ny pris";
  pcAmount.setAttribute("aria-label", pcAmount.placeholder);
  const changes = Store.priceChangesFor(editingId);
  let previous = item.amount;
  const rows = [el("div", { class: "price-edit-row base" },
    el("span", { text: income ? "Startbeløp" : "Startpris" }), el("span", { text: money(item, item.amount) }), el("span"))];
  for (const c of changes) {
    rows.push(el("div", { class: `price-edit-row ${changeTone(item, previous, c.amount)}` },
      el("span", { text: `Fra ${monthShort(c.from_ym)}` }),
      el("span", { text: `${money(item, c.amount)}${percent(previous, c.amount)}` }),
      el("button", {
        type: "button", class: "icon-btn", "aria-label": `Fjern endring fra ${monthShort(c.from_ym)}`, text: "×",
        onclick: () => { Store.deletePriceChange(c.id); renderPriceEditor(); updateDialogHints(); render(); },
      })));
    previous = c.amount;
  }
  document.getElementById("priceHistory").replaceChildren(...rows);
  // Shown on the folded heading: how many changes, and the next one
  const next = nextPriceChange(item);
  document.getElementById("priceSummary").textContent = !changes.length ? ""
    : [`${changes.length} ${changes.length === 1 ? "endring" : "endringer"}`,
      next ? `${money(item, next.amount)} fra ${monthShort(next.from_ym)}` : ""].filter(Boolean).join(" · ");
}

function initPriceEditor() {
  const monthSel = document.getElementById("pcMonth");
  const yearSel = document.getElementById("pcYear");
  monthSel.replaceChildren(...MONTH_NAMES.map((m, i) =>
    el("option", { value: String(i + 1).padStart(2, "0"), text: m })));
  const thisYear = new Date().getFullYear();
  yearSel.replaceChildren(...[-1, 0, 1, 2, 3].map((d) =>
    el("option", { value: String(thisYear + d), text: String(thisYear + d) })));
  // Enter adds the price change instead of submitting the whole item form
  document.getElementById("pcAmount").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      document.getElementById("pcAddBtn").click();
    }
  });
  document.getElementById("pcAddBtn").addEventListener("click", () => {
    const amountInput = document.getElementById("pcAmount");
    const amount = parseAmount(amountInput.value, !!Store.item(editingId)?.currency);
    if (amount === null || Number.isNaN(amount)) {
      amountInput.classList.add("invalid");
      amountInput.focus();
      return;
    }
    amountInput.classList.remove("invalid");
    Store.setPriceChange(editingId, `${yearSel.value}-${monthSel.value}`, amount);
    amountInput.value = "";
    renderPriceEditor();
    updateDialogHints();
    render();
  });
}

// Default for a new price change: next month
function resetPriceForm() {
  const [y, m] = shiftYm(todayYm(), 1).split("-");
  document.getElementById("pcMonth").value = m;
  document.getElementById("pcYear").value = y;
  document.getElementById("pcAmount").value = "";
  document.getElementById("pcAmount").classList.remove("invalid");
}

// ---- Due plan: what is paid when this month ----

function renderDuePlan(items, acts) {
  const box = document.getElementById("duePlan");
  const isCurrent = viewYm === todayYm();
  const today = new Date().getDate();
  const dated = [];
  const undated = [];
  for (const it of items) {
    const occ = occurrencesInMonth(it, viewYm, acts);
    if (occ.length) dated.push(...occ.map((o) => ({ it, ...o })));
    else if (paidInMonth(it, viewYm) !== false) undated.push(it);
  }
  dated.sort((a, b) => a.day - b.day || (a.it.kind === "income" ? -1 : 1));

  if (!dated.length) {
    box.replaceChildren(el("p", { class: "muted small", text:
      "Ingen datoer ennå. Åpne en post og velg når den trekkes eller utbetales, så ser du når pengene går ut og kommer inn." }));
    return;
  }
  let balance = 0;
  let markedToday = false;
  const parts = [];
  if (isCurrent) {
    const left = dated.filter((d) => d.day >= today && d.it.kind === "expense").reduce((s, d) => s + d.amount, 0);
    const coming = dated.filter((d) => d.day >= today && d.it.kind === "income").reduce((s, d) => s + d.amount, 0);
    parts.push(el("div", { class: "due-summary" },
      el("span", {}, "Gjenstår å betale ", el("strong", { text: kr(left) })),
      el("span", {}, "Kommer inn ", el("strong", { text: kr(coming) }))));
  }
  for (const d of dated) {
    const income = d.it.kind === "income";
    balance += income ? d.amount : -d.amount;
    const past = isCurrent && d.day < today;
    if (isCurrent && !past && !markedToday) {
      markedToday = true;
      parts.push(el("div", { class: "today-line", text: `I dag, ${today}.` }));
    }
    parts.push(el(d.it.synthetic ? "div" : "button", {
      type: d.it.synthetic ? null : "button",
      class: `due-row ${income ? "is-in" : "is-out"}${past ? " past" : ""}`,
      "data-nav": `due:${d.it.id}:${d.day}`, "data-item": d.it.id,
      onclick: d.it.synthetic ? null : () => openItemDialog(Store.item(d.it.id)),
    },
      el("span", { class: "due-day", text: `${d.day}.` }),
      el("div", { class: "row-text" },
        el("div", { class: "row-name", text: d.it.name }),
        el("div", { class: "row-meta", text: [d.it.category, d.it.interval_days || d.it.once_date || (d.it.frequency || 1) > 1 ? freqLabel(d.it) : ""].filter(Boolean).join(" · ") })),
      el("div", { class: "due-amounts" },
        el("div", { class: "due-amount", text: `${d.estimate ? "≈ " : ""}${income ? "+" : "−"}${kr(d.amount)}` }),
        el("div", { class: "due-balance", title: "Inn minus ut hittil i måneden", text: `hittil ${kr(balance)}` }))));
  }
  if (isCurrent && !markedToday) parts.push(el("div", { class: "today-line", text: `I dag, ${today}.` }));
  if (undated.length) {
    parts.push(el("p", { class: "muted small undated", text:
      `Uten dato: ${undated.map((it) => it.name).join(", ")}` }));
  }
  box.replaceChildren(...parts);
}

// ---- Accounts ----
// Bills are often paid from their own accounts (car, insurance, a card account
// for subscriptions) so that money isn't spent on food. Items without an
// account belong to the spending account of their person.

function spendingAccounts() {
  const list = Store.accounts().filter((a) => a.type === "spending" && !a.hidden);
  return list.length ? list : [{ id: "", name: "Brukskonto", person_id: null, spending: 1, type: "spending", implicit: true }];
}
// The spending accounts in the order they were added: the first is the main
// one, where items without an account are drawn and purchases go by default.
// (Lists show them by name; this order must not follow the name.)
function spendingByAge() {
  return [...spendingAccounts()].sort((a, b) => (a.sort || 0) - (b.sort || 0) || byName(a, b));
}
const ACCOUNT_TYPES = { spending: "Brukskonto", bills: "Regningskonto", savings: "Sparekonto", credit: "Kredittkort" };
const ACCOUNT_TYPES_PLURAL = { spending: "Brukskontoer", bills: "Regningskontoer", savings: "Sparekontoer", credit: "Kredittkort" };

// Banks let you name accounts after what they are for: «SMÅSPARING»,
// «FORSIKRING». The name tells the type often enough to suggest it.
const ACCOUNT_TYPE_WORDS = [
  ["credit", /mastercard|\bvisa\b|kredittkort|credit ?card|amex|american express/i],
  ["savings", /spar|buffer|aksje|fond|bsu|ferie|reserve|invest|pensjon|krypto/i],
  ["bills", /regning|forsikring|telefon|mobil|strøm|bolig|husleie|lån|faste|abonnement|bil|forbruk ?fast/i],
];
function guessAccountType(name) {
  return ACCOUNT_TYPE_WORDS.find(([, re]) => re.test(name || ""))?.[0] || null;
}
// Spending accounts whose name says otherwise, unless dismissed
function accountTypeSuggestions() {
  if (!featureOn("autosuggest")) return [];
  const dismissed = new Set(Store.setting("account_type_dismissed") || []);
  return Store.accounts()
    .filter((a) => a.type === "spending" && !a.hidden && !dismissed.has(a.id))
    .map((a) => ({ a, type: guessAccountType(a.name) }))
    .filter((s) => s.type && s.type !== "spending");
}
function accountTypeSuggestBox() {
  const list = accountTypeSuggestions();
  if (!list.length) return null;
  const rows = list.map(({ a, type }) => {
    const box = el("input", { type: "checkbox", checked: true, "data-account": a.id, "data-type": type });
    return el("label", { class: "type-suggest-row" }, box,
      el("span", { class: "name", text: a.name }), el("span", { class: "muted", text: `→ ${ACCOUNT_TYPES[type]}` }));
  });
  const apply = () => {
    const chosen = rows.map((r) => r.querySelector("input")).filter((i) => i.checked);
    const skipped = rows.map((r) => r.querySelector("input")).filter((i) => !i.checked).map((i) => i.dataset.account);
    Store.batch("Kontotyper fra navnet", () => {
      for (const i of chosen) {
        const a = Store.accounts().find((x) => x.id === i.dataset.account);
        if (a) Store.saveAccount({ ...a, type: i.dataset.type });
      }
      // Unticked: keep them as spending accounts and stop asking
      if (skipped.length) Store.setSetting("account_type_dismissed", [...(Store.setting("account_type_dismissed") || []), ...skipped], "Kontotyper fra navnet");
    });
    render();
    if (chosen.length) showToast(`${chosen.length} ${chosen.length === 1 ? "konto fikk" : "kontoer fikk"} ny type`, () => undoSteps(1));
  };
  const dismiss = () => {
    Store.setSetting("account_type_dismissed", [...(Store.setting("account_type_dismissed") || []), ...list.map((s) => s.a.id)], "Skjulte forslag til kontotyper");
    render();
  };
  return el("div", { class: "type-suggest" },
    el("p", { class: "small", text: "Ut fra navnet ser dette ut som spare- eller regningskontoer. Da hører de ikke hjemme her:" }),
    ...rows,
    el("div", { class: "type-suggest-actions" },
      el("button", { type: "button", class: "btn-primary small-btn", text: "Bruk", onclick: apply }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Ikke nå", onclick: dismiss })));
}
// Accounts for the pickers: hidden ones left out, except the one chosen now
function shownAccounts(keepId) {
  return Store.accounts().filter((a) => !a.hidden || a.id === keepId);
}
// Anything in the app that points at the account (purchases: the last 90 days)
function accountInUse(a) {
  if (Store.items().some((it) => it.account_id === a.id)) return true;
  if (Store.cards().some((c) => c.account_id === a.id)) return true;
  if (Store.goals().some((g) => g.account_id === a.id)) return true;
  if (Store.setting(`balance:${a.id}`)) return true;
  if (Store.setting("microsave")?.to_account_id === a.id) return true;
  return Store.purchases({ after: addDays(isoDate(new Date()), -90) }).some((p) => p.account_id === a.id);
}
function hideAccounts(list) {
  Store.batch(list.length === 1 ? `Skjulte ${list[0].name}` : `Skjulte ${list.length} kontoer`, () => {
    for (const a of list) Store.saveAccount({ ...a, hidden: 1 });
  });
  render();
  showToast(list.length === 1 ? `Skjulte ${list[0].name}` : `Skjulte ${list.length} kontoer – vises igjen under Oppsett → Kontoer`, () => undoSteps(1));
}

function savingsAccounts() {
  return Store.accounts().filter((a) => a.type === "savings");
}
function accountOf(item) {
  if (item.account_id && Store.accounts().some((a) => a.id === item.account_id)) return item.account_id;
  const spending = spendingByAge();
  return (spending.find((a) => (a.person_id || null) === (item.person_id || null)) || spending[0]).id;
}
function accountVisible(a) {
  if (personFilter === "all") return true;
  if (personFilter === "shared") return !a.person_id;
  return !a.person_id || a.person_id === personFilter;
}

function isoDate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
function daysBetween(a, b) {
  return Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);
}
// "man. 14. des."
function shortDate(iso) {
  const d = new Date(`${iso}T12:00:00`);
  return `${WEEKDAYS[d.getDay()].slice(0, 3)}. ${d.getDate()}. ${MONTH_NAMES[d.getMonth()].slice(0, 3)}.`;
}

// Dated payments of the items with after < date < before, oldest first
function paymentsBetween(items, after, before) {
  const out = [];
  for (let ym = after.slice(0, 7); ym <= before.slice(0, 7); ym = shiftYm(ym, 1)) {
    const acts = Store.actualsFor(ym);
    for (const it of items) {
      for (const o of occurrencesInMonth(it, ym, acts)) {
        const date = payDate(ym, o.day);
        if (date > after && date < before) out.push({ it, date, ...o });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.it.kind === "income" ? -1 : 1));
}

// What's left on a spending account until the next income lands on it:
// balance + income since the balance was entered − bills until the payday
function paydayFigures(account) {
  const today = isoDate(new Date());
  const items = Store.items().filter((it) => !isHiddenPrivate(it) && accountOf(it) === account.id);
  const incomes = items.filter((it) => it.kind === "income");
  const next = paymentsBetween(incomes, today, addDays(today, 62))[0] || null;
  const until = next ? next.date : addDays(today, 31);
  const balance = Store.setting(`balance:${account.id}`);
  const from = balance && balance.date <= today ? balance.date : today;
  const bills = paymentsBetween(items.filter((it) => it.kind === "expense"), from, until);
  const arrived = balance ? paymentsBetween(incomes, from, addDays(today, 1)) : [];
  const billSum = bills.reduce((s, b) => s + b.amount, 0);
  // Purchases logged after the balance was entered have left the account too
  const since = balance ? purchasesSince(account.id, balance.date, balance.at) : [];
  const spent = since.reduce((s, p) => s + p.amount, 0);
  // Micro-saving: the bank moves a few kroner per card purchase as well
  const micro = balance ? microSaveFor(account.id, since) : 0;
  const left = balance ? balance.amount + arrived.reduce((s, b) => s + b.amount, 0) - billSum - spent - micro : null;
  return { today, next, until, balance, bills, arrived, billSum, spent, micro, left, days: Math.max(1, daysBetween(today, until)) };
}

// «Disponibelt 117 kr, hentet fra banken 11:58 · saldo 352 kr»
function bankBalanceText(b) {
  const at = b.fetched ? ` ${new Date(b.fetched).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" })}` : " i dag";
  return `Disponibelt, hentet fra banken${at}${Number.isFinite(b.booked) ? ` · saldo ${kr(b.booked)} (med reserverte kjøp)` : ""}`;
}

// A balance a few days old still gives a useful figure: the bills, income and
// purchases since are counted. It is marked as an estimate («≈»).
const BALANCE_ROUGH_DAYS = 14;
function paydayAmountText(f) {
  const age = f.balance ? daysBetween(f.balance.date, f.today) : 0;
  return age > BALANCE_FRESH_DAYS ? `≈ ${kr(f.left)}` : kr(f.left);
}

const paydayOpen = new Set(); // accounts whose bill list is unfolded

// What belongs to one spending account: the figure, its balance field and
// the bills before payday
// «Varsel om lav saldo»: a limit for «Igjen til neste utbetaling» (synced; notify.js warns below it)
const lowBalanceLimit = () => Store.setting("low_balance")?.limit || null;
const belowLimit = (left) => lowBalanceLimit() !== null && left !== null && left < lowBalanceLimit();

function paydayContent(a, f, compact = false) {
  const key = `balance:${a.id}`;
  const input = el("input", {
    type: "text", inputmode: "numeric", class: "amount-input", id: `balance-${a.id || "default"}`,
    value: f.balance ? String(f.balance.amount) : "", placeholder: "Saldo",
    "data-focus-key": key, "aria-label": `Saldo på ${a.name}`,
    onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
    onchange: (e) => {
      const amount = parseAmount(e.target.value);
      if (Number.isNaN(amount)) { e.target.classList.add("invalid"); return; }
      Store.setSetting(key, amount === null ? null : { amount, date: isoDate(new Date()), at: Date.now() }, `Saldo på ${a.name}`);
      paydayAccountsOpen.add(a.id); // stays open with its new figure
      rerenderKeepingFocus();
    },
  });
  const age = f.balance ? daysBetween(f.balance.date, f.today) : null;
  const ageText = age === null ? "Skriv inn det som står på kontoen nå."
    : age === 0 ? (f.balance.source === "bank" ? bankBalanceText(f.balance) : "Oppdatert i dag") : age === 1 ? "Oppdatert i går"
      : age > BALANCE_ROUGH_DAYS ? `Over to uker gammel (${shortDate(f.balance.date)}) – anslaget blir usikkert, oppdater saldoen`
        : `Oppdatert for ${age} dager siden – anslått med trekk og kjøp etter det`;
  const nextText = f.next
    ? `neste utbetaling: ${f.next.it.name} ${shortDate(f.next.date)}`
    : "ingen utbetaling registrert de neste to månedene";
  const big = f.left === null
    ? el("div", { class: "payday-sub", text: `Regninger før det: ${kr(f.billSum)} · ${nextText}` })
    : el("div", {},
      // In the shared card the row's summary already shows the figure
      compact ? null : el("div", { class: `payday-big ${f.left >= 0 ? "good" : "bad"}`, text: paydayAmountText(f) }),
      el("div", { class: "payday-sub", text: `≈ ${kr(Math.floor(f.left / f.days))} per dag i ${f.days} ${f.days === 1 ? "dag" : "dager"} · ${nextText}` }),
      belowLimit(f.left) ? el("div", { class: "payday-low", text: `Under grensen din på ${kr(lowBalanceLimit())}` }) : null);
  const rows = [...f.arrived.map((p) => ({ ...p, in: true })), ...f.bills];
  const spentLine = f.spent ? el("div", { class: "payday-sub", text: `Kjøp ført siden saldoen: −${kr(f.spent)}${f.micro ? ` · mikrospar −${kr(f.micro)}` : ""}` }) : null;
  return [big,
    el("div", { class: "balance-row", "data-nav": `balance:${a.id}` },
      el("label", { for: input.id, text: `Saldo på ${a.name}` }), input,
      el("span", { class: "muted", text: ageText })),
    spentLine,
    rows.length ? el("details", { class: "payday-bills", open: paydayOpen.has(a.id) || null,
      ontoggle: (e) => { if (e.target.open) paydayOpen.add(a.id); else paydayOpen.delete(a.id); } },
      el("summary", { class: "price-head", "data-nav": `bills:${a.id}` },
        el("span", { text: `${f.bills.length} regninger før neste utbetaling` }), el("strong", { text: `−${kr(f.billSum)}` })),
      ...rows.map((p) => el("div", { class: `payday-bill${p.in ? " is-in" : ""}` },
        el("span", { class: "due-day", text: `${Number(p.date.slice(8))}.` }),
        el("span", { class: "name", text: p.in ? `${p.it.name} (kommet inn)` : p.it.name }),
        el("span", { class: "amt", text: `${p.estimate ? "≈ " : ""}${p.in ? "+" : "−"}${kr(p.amount)}` }))))
      : el("p", { class: "muted small", text: "Ingen regninger fra denne kontoen før neste utbetaling." })];
}

const paydayAccountsOpen = new Set(); // spending accounts unfolded in the shared card

// One card. With several spending accounts: the total on top and each
// account as a row that unfolds to its balance and bills.
// ---- Payday checklist ----
// On the day the income lands (and five days after) the transfers to make
// come up as a list to tick off: the bill accounts, the big bills and the
// savings goals. Ticks are synced, per payday.

function paydayTransfers() {
  const list = setAsideGroups().filter((g) => g.perMonth > 0).map((g) => ({
    key: `acc:${g.a.id}`, name: g.spending ? "Store regninger (egen sparekonto)" : g.a.name,
    account: g.spending ? null : g.a, amount: g.perMonth }));
  const restGoals = restGoalIds();
  for (const g of Store.goals().filter(goalVisible)) {
    if (restGoals.has(g.id)) continue; // filled by earmarked money, not moved by you
    const amount = goalMonthly(g);
    if (!(amount > 0)) continue;
    const a = g.account_id && Store.accounts().find((x) => x.id === g.account_id);
    list.push({ key: `goal:${g.id}`, name: `Sparemål: ${g.name}`, account: a || null, amount, goal: g });
  }
  return list;
}

// Earmarked income pays its bill and is not moved by you: no checklist for it
function currentPayday() {
  const today = isoDate(new Date());
  const marks = earmarks();
  const incomes = Store.items().filter((it) => it.kind === "income" && !isHiddenPrivate(it) && !marks[it.id]);
  return paymentsBetween(incomes, addDays(today, -6), addDays(today, 1)).at(-1) || null;
}

// This payout's part of the month's transfers: its share of the month's
// income. AAP every other week gets half (a third in a month with three);
// a monthly salary alone gets all of it. Others' private income counts too,
// its amounts are open.
function paydayShare(pay) {
  const ym = pay.date.slice(0, 7);
  const marks = earmarks();
  const incomes = Store.items().filter((it) => it.kind === "income" && !marks[it.id]);
  const total = paymentsBetween(incomes, `${ym}-00`, `${ym}-32`).reduce((s, p) => s + Math.max(0, p.amount || 0), 0);
  const mine = Math.max(0, pay.amount || 0);
  return total > 0 && mine > 0 ? Math.min(1, mine / total) : 1;
}

function shareText(share) {
  for (const [n, word] of [[2, "halvparten"], [3, "en tredjedel"], [4, "en firedel"]]) {
    if (Math.abs(share - 1 / n) < 0.005) return word;
  }
  return `${Math.round(share * 100)} %`;
}

function renderPaydayChecklist() {
  const box = document.getElementById("paydayChecklist");
  if (!box) return;
  const pay = typeof featureOn === "function" && featureOn("paydaylist") ? currentPayday() : null;
  const share = pay ? paydayShare(pay) : 1;
  const monthTotal = pay ? paydayTransfers().reduce((n, t) => n + t.amount, 0) : 0;
  const transfers = pay ? paydayTransfers().map((t) => ({ ...t, amount: Math.round(t.amount * share) })).filter((t) => t.amount > 0) : [];
  const key = pay && `paydaylist:${pay.date}`;
  const state = (key && Store.setting(key)) || { done: [], dismissed: false };
  const left = transfers.filter((t) => !state.done.includes(t.key));
  if (!pay || !transfers.length || state.dismissed || !left.length) { box.replaceChildren(); return; }
  const save = (next, label) => { Store.setSetting(key, next, label); render(); };
  const total = left.reduce((s, t) => s + t.amount, 0);
  // «Overfør» straight from the list with this device's SpareBank 1 login (transfer.js)
  const canSend = featureOn("transfers") && transferSources().length > 0;
  const sent = state.sent || {};
  const sendBtn = (t) => {
    const s = sent[t.key];
    if (s) return el("span", { class: `transfer-sent${s.unsure ? " unsure" : ""}`,
      text: s.unsure ? "Sjekk nettbanken" : "Sendt", title: s.unsure ? "Fikk ikke svar fra banken. Sjekk i nettbanken om overføringen gikk." : `Sendt til banken ${shortDate(s.at.slice(0, 10))}` });
    if (!canSend || state.done.includes(t.key) || !transferTarget(t)) return null;
    return el("button", { type: "button", class: "btn-ghost small-btn transfer-btn", text: "Overfør",
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); openTransfer(t, pay, key); } });
  };
  box.replaceChildren(el("div", { class: "card payday-list" },
    el("h2", {}, el("span", { text: `${pay.it.name} er kommet – overfør ${kr(total)}` })),
    share < 1 ? el("p", { class: "small", text: `Det er ${shareText(share)} av månedens ${kr(monthTotal)}, fordi ${pay.it.name} er ${shareText(share)} av det som kommer inn denne måneden. Resten tas ved de andre utbetalingene.` }) : null,
    el("p", { class: "muted small", text: canSend
      ? "Trykk «Overfør» for å sende overføringen i SpareBank 1, eller huk av når du har gjort det i nettbanken."
      : "Huk av etter hvert som du overfører i nettbanken. Trykk på kontonummeret for å kopiere det." }),
    ...transfers.map((t) => el("label", { class: `payday-list-row${state.done.includes(t.key) ? " done" : ""}`, "data-nav": `paydaylist:${t.key}` },
      el("input", { type: "checkbox", checked: state.done.includes(t.key) || null,
        onchange: (e) => save({ ...state, done: e.target.checked ? [...state.done, t.key] : state.done.filter((k) => k !== t.key) },
          `${e.target.checked ? "Overført" : "Ikke overført"}: ${t.name}`) }),
      el("span", { class: "name", text: t.name }),
      t.account ? accountNumberChip(t.account) : null,
      el("strong", { class: "amt", text: kr(t.amount) }),
      sendBtn(t))),
    el("div", { class: "type-suggest-actions" },
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Ikke nå", onclick: () => save({ ...state, dismissed: true }, "Skjulte overføringslisten") }))));
}

function renderPayday() {
  renderPaydayChecklist();
  const box = document.getElementById("paydayCards");
  const accounts = spendingAccounts().filter(accountVisible);
  if (!accounts.length) { box.replaceChildren(); return; }
  // Fresh figures from the bank without going to Oppsett
  const fetchBtn = typeof bankCanFetch === "function" && bankCanFetch()
    ? el("button", { type: "button", class: "btn-ghost small-btn bank-fetch-now", title: `Hent saldo og transaksjoner fra banken (${bankFetchedText()})`,
      "aria-label": `Hent fra banken, ${bankFetchedText()}`, text: `↻ ${bankFetchedText()}`, onclick: (e) => bankFetchNow(e.currentTarget) }) : null;
  const head = el("h2", { class: fetchBtn ? "payday-head" : null }, el("span", { text: "Igjen til neste utbetaling" }), fetchBtn);
  if (accounts.length === 1) {
    box.replaceChildren(el("div", { class: "card payday-card" }, head, ...paydayContent(accounts[0], paydayFigures(accounts[0])).filter(Boolean)));
    return;
  }
  const figures = accounts.map((a) => ({ a, f: paydayFigures(a) }));
  const known = figures.filter((x) => x.f.left !== null);
  const total = known.reduce((n, x) => n + x.f.left, 0);
  // Accounts in use (a balance, bills or income on them) get a row each; the
  // rest wait together on one folded line instead of making the card long
  const sorters = [["name", "Navn", (x, y) => byName(x.a, y.a)], ["left", "Mest igjen", byAmountDesc((x) => x.f.left)]];
  const used = sortedBy("payday", figures.filter(({ f }) => f.balance || f.bills.length || f.next), sorters);
  const idle = figures.filter((x) => !used.includes(x));
  const row = ({ a, f }) => el("details", { class: "payday-account", open: paydayAccountsOpen.has(a.id) || null,
    ontoggle: (e) => { if (e.target.open) paydayAccountsOpen.add(a.id); else paydayAccountsOpen.delete(a.id); } },
  el("summary", { "data-nav": `payday:${a.id}` },
    el("span", { class: "name", text: a.name }),
    el("span", { class: "muted small payday-row-meta", text: [f.balance ? `saldo ${kr(f.balance.amount)}` : "", f.next ? `til ${shortDate(f.next.date)}` : ""].filter(Boolean).join(" · ") }),
    el("strong", { class: f.left === null ? "muted" : f.left >= 0 ? "good" : "bad", text: f.left === null ? "skriv inn saldo" : paydayAmountText(f) })),
  ...paydayContent(a, f, true).filter(Boolean));
  const idleOpen = idle.some(({ a }) => paydayAccountsOpen.has(a.id)) || paydayAccountsOpen.has("idle");
  box.replaceChildren(el("div", { class: "card payday-card" }, head,
    known.length ? el("div", { class: `payday-big ${total >= 0 ? "good" : "bad"}`, text: kr(total) }) : null,
    el("div", { class: "payday-sub", text: [used.length ? `${used.length} brukskontoer i bruk` : `${accounts.length} brukskontoer`, known.length < used.length ? `saldo mangler på ${used.length - known.length}` : ""].filter(Boolean).join(" · ") }),
    accountTypeSuggestBox(),
    used.length > 1 ? sortToggle("payday", sorters) : null,
    ...used.map(row),
    idle.length ? el("details", { class: "payday-idle", open: idleOpen || null,
      ontoggle: (e) => { if (e.target.open) paydayAccountsOpen.add("idle"); else paydayAccountsOpen.delete("idle"); } },
    el("summary", { "data-nav": "payday:idle" },
      el("span", { class: "name", text: `${idle.length} ${idle.length === 1 ? "brukskonto" : "brukskontoer"} til uten saldo og regninger` })),
    el("p", { class: "muted small" }, "Er noen av dem sparekontoer eller regningskontoer? Gi dem riktig type, så forsvinner de herfra. ",
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Oppsett → Kontoer",
        onclick: () => { setTab("settings"); const c = document.getElementById("accountList"); openSettingsCardOf(c); c.scrollIntoView({ block: "start" }); } })),
    (() => {
      const unused = idle.map(({ a }) => a).filter((a) => !a.implicit && !accountInUse(a));
      return unused.length ? el("p", { class: "muted small" },
        `${unused.length === idle.length ? "Ingen av dem er" : `${unused.length} av dem er ikke`} brukt til noe i appen. `,
        el("button", { type: "button", class: "btn-ghost small-btn", text: unused.length === 1 ? "Skjul den" : `Skjul ${unused.length}`,
          onclick: () => hideAccounts(unused) })) : null;
    })(),
    ...idle.map(row)) : null));
}

// ---- Account numbers ----
// Norwegian account numbers: 11 digits, the last a MOD11 check digit.

function accountDigits(text) {
  return String(text || "").replace(/\D/g, "");
}
function validAccountNumber(digits) {
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((s, w, i) => s + w * Number(digits[i]), 0);
  const check = (11 - (sum % 11)) % 11;
  return check !== 10 && check === Number(digits[10]);
}
function formatAccountNumber(digits) {
  return digits && digits.length === 11 ? `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}` : digits || "";
}
// Reads an input; returns the digits, "" for empty, or null (and marks it) when wrong
function readAccountNumber(input) {
  const digits = accountDigits(input.value);
  const ok = !digits || validAccountNumber(digits);
  input.classList.toggle("invalid", !ok);
  input.title = ok ? "" : "Kontonummeret stemmer ikke – sjekk sifrene (11 siffer)";
  return ok ? digits : null;
}
function copyAccountNumber(a) {
  navigator.clipboard?.writeText(a.number).then(
    () => showToast(`Kopierte ${formatAccountNumber(a.number)} (${a.name})`),
    () => showToast(formatAccountNumber(a.number)));
}
function accountNumberChip(a) {
  return a.number ? el("button", { type: "button", class: "account-number", title: "Kopier kontonummeret",
    "aria-label": `Kopier kontonummeret til ${a.name}`, text: formatAccountNumber(a.number),
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); copyAccountNumber(a); } }) : null;
}

// The name of an account or a card, changed where it stands
function nameInput(x, what, save) {
  return el("input", { type: "text", class: "name name-edit", value: x.name, autocomplete: "off", "aria-label": `Navn på ${what}`,
    onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") { e.target.value = x.name; e.target.blur(); } },
    onchange: (e) => {
      const name = e.target.value.trim();
      if (!name || name === x.name) { e.target.value = x.name; return; }
      save(name);
      render();
    } });
}

// Accounts and cards named almost the same: how they're told apart, and a nudge to rename
function nameClashBox() {
  const pairs = nameClashes();
  if (!pairs.length) return null;
  const label = (x) => (x.kind === "card" ? cardLabel(x.it) : accountLabel(x.it));
  const what = (x) => (x.kind === "card" || x.it.type === "credit" ? "kortet" : `${(ACCOUNT_TYPES[x.it.type] || "konto").toLowerCase()}en`);
  return el("div", { class: "name-clash" },
    el("p", { class: "small", text: "Noen heter nesten det samme. I valglistene står det derfor hva de er:" }),
    el("ul", {}, ...pairs.map(([a, b]) => el("li", { class: "small" }, `${what(a)} «${a.it.name}» og ${what(b)} «${b.it.name}»: `,
      el("b", { text: label(a) }), " og ", el("b", { text: label(b) })))),
    el("p", { class: "muted small", text: "Vil du heller ha tydeligere navn, trykker du på et navn nedenfor og skriver et nytt." }));
}

function renderAccountSettings() {
  const people = Store.people();
  const personSel = document.getElementById("newAccountPerson");
  const keep = personSel.value;
  personSel.replaceChildren(el("option", { value: "", text: "Felles" }),
    ...people.map((p) => el("option", { value: p.id, text: p.name })));
  personSel.value = keep;
  personSel.hidden = people.length === 0;
  // By type, then by name or by the balance last known (none last)
  const order = { spending: 0, bills: 1, savings: 2, credit: 3 };
  const balanceOf = (a) => Store.setting(`balance:${a.id}`)?.amount ?? null;
  const sorters = [["name", "Navn", byName], ["balance", "Saldo", byAmountDesc(balanceOf)]];
  const within = sortChoice("accounts", sorters)[2];
  const accounts = Store.accounts().sort((a, b) => order[a.type] - order[b.type] || within(a, b));
  document.getElementById("accountSuggest").replaceChildren(...[accountTypeSuggestBox(), nameClashBox(),
    accounts.length > 1 ? sortToggle("accounts", sorters) : null].filter(Boolean));
  document.getElementById("accountList").replaceChildren(...accounts.map((a) =>
    el("div", { class: `account-row${a.hidden ? " is-hidden" : ""}`, "data-nav": `account:${a.id}` },
      nameInput(a, "kontoen", (name) => Store.saveAccount({ ...a, name })),
      (() => {
        // The type can be changed: an account added as the wrong kind would
        // otherwise get its own «Igjen til neste utbetaling» card for good
        const sel = el("select", { class: "account-type", "aria-label": `Type konto for ${a.name}`,
          onchange: (e) => { Store.saveAccount({ ...a, type: e.target.value }); render(); } },
        ...Object.entries(ACCOUNT_TYPES).map(([v, t]) => el("option", { value: v, text: t })));
        sel.value = a.type;
        return sel;
      })(),
      el("span", { class: "tag", text: [balanceOf(a) !== null ? kr(balanceOf(a)) : "", a.hidden ? "skjult" : "",
        a.person_id ? personName(a.person_id) : people.length ? "felles" : ""].filter(Boolean).join(" · ") }),
      el("button", {
        type: "button", class: "icon-btn", "aria-label": `Slett kontoen ${a.name} (kan angres)`, text: "×",
        onclick: (e) => confirmTap(e.currentTarget, "Slett kontoen?", () => {
          Store.deleteAccount(a.id); render(); showToast(`Slettet kontoen «${a.name}»`, () => undoSteps(1));
        }),
      }),
      el("div", { class: "account-number-row" },
        el("input", { type: "text", inputmode: "numeric", class: "account-number-input", value: formatAccountNumber(a.number),
          placeholder: "Kontonummer", autocomplete: "off", "aria-label": `Kontonummer for ${a.name}`,
          onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
          onchange: (e) => {
            const digits = readAccountNumber(e.target);
            if (digits === null || digits === (a.number || "")) return;
            Store.saveAccount({ ...a, number: digits });
            render();
          } }),
        a.number ? el("button", { type: "button", class: "icon-btn", "aria-label": `Kopier kontonummeret til ${a.name}`, title: "Kopier", text: "⧉",
          onclick: () => copyAccountNumber(a) }) : null,
        el("button", { type: "button", class: "btn-ghost small-btn account-hide", "aria-label": `${a.hidden ? "Vis" : "Skjul"} ${a.name}`,
          title: a.hidden ? "Vis kontoen i oversikten og valglistene igjen" : "Skjul kontoen fra oversikten og valglistene",
          text: a.hidden ? "Vis" : "Skjul",
          onclick: () => {
            if (a.hidden) { Store.saveAccount({ ...a, hidden: 0 }); render(); } else hideAccounts([a]);
          } })),
      bankShareControl(a))));
  // A heading before the first account of each type
  document.querySelectorAll("#accountList .account-row").forEach((row, i) => {
    const type = accounts[i].type;
    if (type !== accounts[i - 1]?.type) row.before(el("h3", { class: "settings-sub", text: ACCOUNT_TYPES_PLURAL[type] || ACCOUNT_TYPES[type] }));
  });
  renderCardSettings(accounts);
}

// ---- Bank cards and how bills are paid ----

const PAY_METHODS = { autotrekk: "Autotrekk", efaktura: "eFaktura", kort: "Bankkort" };
const BANKS = ["DNB", "SpareBank 1", "Nordea", "Handelsbanken", "Danske Bank", "Sbanken", "Storebrand",
  "Sparebanken Vest", "Sparebanken Sør", "Sparebanken Møre", "Eika", "Bank Norwegian", "KLP Banken",
  "Landkreditt Bank", "Santander", "re:member", "Komplett Bank", "Instabank", "Revolut"];

// Names that say the same once the kind words are gone: «Revolut regninger» (account)
// and «Revolut» (card) are both «revolut». Such names get what they are in lists.
const NAME_KIND_WORDS = new Set(["konto", "kontoen", "kort", "kortet", "bankkort", "visa", "mastercard", "debet", "debit", "kreditt",
  "regning", "regninger", "regningskonto", "brukskonto", "sparekonto", "bruk", "spare", "sparing", "felles", "felleskonto"]);
function nameCore(name) {
  return String(name || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !NAME_KIND_WORDS.has(w));
}
function namesClash(a, b) {
  const x = nameCore(a);
  const y = nameCore(b);
  if (!x.length || !y.length) return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w) => long.includes(w));
}
// Does the name say what it is? «Revolut-kort», «Revolut regninger» do; «Revolut» doesn't
const nameTells = (x) => (x.kind === "card" ? /kort|visa|mastercard|debet|debit|kreditt/i : /konto|regning|bruk|spar|felles/i).test(x.it.name);
// Accounts and cards with a name like another's, where one of them doesn't
// say what it is: [[a, b], …] ({ kind: "account" | "card", it })
function nameClashes() {
  const all = [...Store.accounts().map((it) => ({ kind: "account", it })), ...Store.cards().map((it) => ({ kind: "card", it }))];
  const out = [];
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => {
    if (namesClash(a.it.name, b.it.name) && (!nameTells(a) || !nameTells(b))) out.push([a, b]);
  }));
  return out;
}
const clashes = (kind, id) => nameClashes().some((pair) => pair.some((x) => x.kind === kind && x.it.id === id));

// «Visa ··1234 (DNB)»; with a name like an account's: «Revolut (kort ··1234)»
const cardLabel = (c) => {
  if (!clashes("card", c.id)) return `${c.name}${c.last4 ? ` ··${c.last4}` : ""}${c.bank ? ` (${c.bank})` : ""}`;
  const bank = c.bank && !c.name.toLowerCase().includes(c.bank.toLowerCase()) ? `, ${c.bank}` : "";
  return `${c.name} (${/kort/i.test(c.name) ? "" : "kort"}${c.last4 ? ` ··${c.last4}` : ""}${bank})`.replace("( ", "(");
};
// «Bilkonto»; with a name like a card's or another account's: «Revolut regninger (regningskonto)»
const accountLabel = (a) => (clashes("account", a.id) ? `${a.name} (${(ACCOUNT_TYPES[a.type] || "konto").toLowerCase()})` : a.name);
const accountNameOf = (id) => {
  const a = id ? Store.accounts().find((x) => x.id === id) : null;
  return a ? accountLabel(a) : "brukskontoen";
};

// «Autotrekk fra Bilkonto», «eFaktura», «Kort: Visa (DNB)»
function payLabel(it) {
  if (it.kind !== "expense" || !it.pay_method) return "";
  if (it.pay_method === "kort") {
    const card = it.card_id && Store.cards().find((c) => c.id === it.card_id);
    return card ? `Kort: ${cardLabel(card)}` : "Bankkort";
  }
  const account = it.account_id && Store.accounts().find((a) => a.id === it.account_id);
  return `${PAY_METHODS[it.pay_method]}${account ? ` fra ${accountLabel(account)}` : ""}`;
}

function fillBankOptions() {
  fillOptions("bankOptions", [...new Set([...Store.cards().map((c) => c.bank).filter(Boolean), ...BANKS])]);
}

const accountOptions = (accounts) => [el("option", { value: "", text: "Brukskontoen (standard)" }),
  ...accounts.map((a) => el("option", { value: a.id, text: accountLabel(a) }))];

// A card always draws from an account: with accounts set up there is no
// «standard» choice; a card saved without one shows (and counts as) the
// spending account of this device's person
const cardAccountOptions = (accounts) => (accounts.length
  ? accounts.map((a) => el("option", { value: a.id, text: `${a.name} (${ACCOUNT_TYPES[a.type].toLowerCase()})` }))
  : [el("option", { value: "", text: "Brukskontoen" })]);

function renderCardSettings(accounts) {
  const cards = Store.cards();
  const used = new Map();
  for (const it of Store.items()) if (it.card_id) used.set(it.card_id, (used.get(it.card_id) || 0) + 1);
  document.getElementById("cardList").replaceChildren(...cards.map((c) => {
    const sel = el("select", { class: "card-account", "aria-label": `Konto for ${c.name}`,
      onchange: (e) => { Store.saveCard({ ...c, account_id: e.target.value || null }); render(); } },
    ...cardAccountOptions(accounts));
    sel.value = c.account_id && accounts.some((a) => a.id === c.account_id) ? c.account_id : (accounts.length ? defaultPurchaseAccount() : "");
    const last4 = el("input", { type: "text", inputmode: "numeric", maxlength: "4", class: "card-last4", value: c.last4 || "",
      placeholder: "4 siste", "aria-label": `Siste fire siffer på ${c.name}`,
      onchange: (e) => {
        const v = e.target.value.replace(/\D/g, "");
        if (v && v.length !== 4) { e.target.classList.add("invalid"); return; }
        Store.saveCard({ ...c, last4: v || null }); render();
      } });
    const n = used.get(c.id) || 0;
    return el("div", { class: "account-row card-row", "data-nav": `card:${c.id}` },
      nameInput(c, "kortet", (name) => Store.saveCard({ ...c, name })),
      el("span", { class: "tag", text: [c.bank, n ? `${n} ${n === 1 ? "post" : "poster"}` : ""].filter(Boolean).join(" · ") }),
      el("button", { type: "button", class: "icon-btn", "aria-label": `Fjern ${c.name}`, text: "×",
        onclick: () => { Store.deleteCard(c.id); render(); } }),
      el("div", { class: "account-number-row" }, el("span", { class: "muted small", text: "Trekker fra" }), accounts.length ? sel : el("span", { class: "small", text: "Brukskontoen" }), last4));
  }));
  const newAcc = document.getElementById("newCardAccount");
  const keep = newAcc.value;
  newAcc.replaceChildren(...cardAccountOptions(accounts));
  newAcc.value = keep && accounts.some((a) => a.id === keep) ? keep : (accounts.length ? defaultPurchaseAccount() : "");
  newAcc.hidden = accounts.length === 0;
  fillBankOptions();
}

function payValue() {
  return document.querySelector("#paySeg .active")?.dataset.value || null;
}

// «Betales fra» / «Kommer inn på»: one select for cards and accounts, valued
// "card:<id>", "acc:<id>" (acc: alone = the spending account) or "new".
// A card brings its account; autotrekk/eFaktura is just information.
function fillPayFrom(kind, item) {
  const accounts = shownAccounts(item?.account_id);
  const cards = kind === "expense" ? Store.cards() : [];
  const sel = document.getElementById("fPayFrom");
  const accountOpts = accounts.length
    ? accounts.map((a) => el("option", { value: `acc:${a.id}`, text: accountLabel(a) }))
    : [el("option", { value: "acc:", text: "Brukskontoen" })];
  sel.replaceChildren(
    ...(kind === "expense" ? [el("optgroup", { label: "Kort" },
      ...cards.map((c) => el("option", { value: `card:${c.id}`, text: cardLabel(c) })),
      el("option", { value: "new", text: "+ Nytt kort …" }))] : []),
    el("optgroup", { label: "Konto" }, el("option", { value: "acc:", text: accounts.length ? "Ikke valgt (brukskontoen)" : "Brukskontoen" }),
      ...(accounts.length ? accountOpts : [])));
  const value = item?.card_id && cards.some((c) => c.id === item.card_id) ? `card:${item.card_id}`
    : item?.account_id && accounts.some((a) => a.id === item.account_id) ? `acc:${item.account_id}` : "acc:";
  sel.value = value;
  const newAcc = document.getElementById("fNewCardAccount");
  newAcc.replaceChildren(...cardAccountOptions(accounts));
  newAcc.value = accounts.length ? defaultPurchaseAccount() : "";
  newAcc.hidden = !accounts.length;
  for (const id of ["fNewCardName", "fNewCardBank", "fNewCardLast4"]) document.getElementById(id).value = "";
}

// «Øremerket til» on an income: the bills it can pay
function fillEarmark(item) {
  const sel = document.getElementById("fEarmark");
  if (!sel) return;
  const bills = Store.items().filter((it) => it.kind === "expense" && !isHiddenPrivate(it) && itemMode(it) !== "spending");
  const current = item ? earmarkOf(item.id) : null;
  sel.replaceChildren(el("option", { value: "", text: "Ikke øremerket" }),
    ...itemOptgroups(bills, (it) => `${it.name}${accountOf(it) ? ` (${accountNameOf(accountOf(it))})` : ""}`));
  sel.value = current || "";
}

function updatePayFields() {
  const expense = segValue("kindSeg") === "expense";
  const earmarkField = document.getElementById("earmarkField");
  if (earmarkField) earmarkField.hidden = expense;
  const from = document.getElementById("fPayFrom").value;
  const accounts = Store.accounts();
  document.getElementById("accountLabel").textContent = expense ? "Betales fra" : "Kommer inn på";
  document.getElementById("newCardRow").hidden = from !== "new";
  // Autotrekk/eFaktura only says how a bill reaches the account; a card is a card
  document.getElementById("payField").hidden = !expense || from === "new" || from.startsWith("card:");
  document.getElementById("accountField").hidden = !expense && accounts.length === 0;
  const hint = document.getElementById("accountHint");
  const card = from.startsWith("card:") && Store.cards().find((c) => `card:${c.id}` === from);
  hint.textContent = card ? `Kortet trekker fra ${accountNameOf(card.account_id)}. Endres under Oppsett → Kontoer → Bankkort.`
    : accounts.length === 0 && !Store.cards().length ? "Alt går fra brukskontoen. Legg til kontoer og kort under Oppsett → Kontoer." : "";
  hint.hidden = !hint.textContent;
}

// ---- Transfers and money set aside for big bills ----

function monthDiff(a, b) {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
}

// Quarterly/yearly bill: how much should have been put aside by now. One
// share (amount / frequency) is set aside every month after the last payment,
// so the full amount is there in the payment month until the payment day.
function setAsideFor(it, today = new Date()) {
  const f = it.frequency || 1;
  const ym = ymOf(today);
  const perMonth = Math.round(amountAt(it, ym) / f);
  if (it.once_date) {
    const months = monthDiff(ym, it.once_date.slice(0, 7));
    if (months < 1) return null;
    return { perMonth: Math.ceil(amountAt(it, it.once_date.slice(0, 7)) / months), saved: null,
      target: amountAt(it, it.once_date.slice(0, 7)), next: it.once_date.slice(0, 7), once: true };
  }
  if (f === 1 || it.interval_days || !it.due_month) return null;
  // Most recent payment month that has been drawn
  let last = ym;
  for (let n = 0; n < 12 && !paidInMonth(it, last); n++) last = shiftYm(last, -1);
  if (last === ym && today.getDate() < dueDayIn(it, ym)) last = shiftYm(last, -f);
  const saved = Math.min(f, monthDiff(last, ym)) * perMonth;
  return { perMonth, saved, target: amountAt(it, shiftYm(last, f)), next: shiftYm(last, f) };
}

// What should go to each bill account every month (and the big bills on a
// spending account, to put aside), for the accounts in the person filter
// Earmarked money: an income that pays (part of) one bill (setting earmarks
// = { incomeItemId: billItemId }), such as a partner's transfer for the
// mortgage. It is taken off what has to be moved to the bill's account; what
// is left over stays there.
function earmarks() {
  return Store.setting("earmarks") || {};
}
function earmarkOf(incomeId) {
  const id = earmarks()[incomeId];
  return id && Store.item(id) ? id : null;
}
function setEarmark(incomeId, billId) {
  const next = { ...earmarks() };
  if (billId) next[incomeId] = billId; else delete next[incomeId];
  const bill = billId && Store.item(billId);
  Store.setSetting("earmarks", next, bill ? `Øremerket til «${bill.name}»` : "Fjernet øremerking");
}
// The incomes earmarked for a bill, and what they bring a month
function earmarkedFor(bill, ym = todayYm()) {
  const marks = earmarks();
  return Store.items().filter((it) => it.kind === "income" && marks[it.id] === bill.id && activeIn(it, ym))
    .map((it) => ({ it, amount: Math.max(0, monthly(it, ym)) })).filter((x) => x.amount > 0);
}

// What an earmarked income brings beyond its bill, saved: setting
// earmarkrest = { incomeId: { goal, from: 'YYYY-MM' } }. Each month the income
// has come in, the rest goes into the goal (event rest:<goal>:<ym>, once).
// It isn't money you move, so the goal is left out of the payday list.
function earmarkRests() {
  return Store.setting("earmarkrest") || {};
}
function restGoalOf(incomeId) {
  const r = earmarkRests()[incomeId];
  return r && Store.goals().find((g) => g.id === r.goal) ? r : null;
}
function restGoalIds() {
  return new Set(Object.values(earmarkRests()).map((r) => r.goal));
}
// The rest a month: the income's planned amount beyond the bill's
function earmarkRest(income, ym = todayYm()) {
  const bill = Store.item(earmarkOf(income.id) || "");
  return bill ? Math.max(0, monthly(income, ym) - monthly(bill, ym)) : 0;
}
function restGoalName(income) {
  return /^fra\s/i.test(income.name) ? `Rest ${income.name.charAt(0).toLowerCase()}${income.name.slice(1)}` : `Rest av ${income.name}`;
}
function makeRestGoal(income) {
  const rest = earmarkRest(income);
  if (!rest || restGoalOf(income.id)) return null;
  const acc = Store.item(earmarkOf(income.id))?.account_id || income.account_id || null;
  const name = restGoalName(income);
  let id = null;
  Store.batch(`Nytt sparemål «${name}»`, () => {
    id = Store.saveGoal({ name, target: rest * 12, saved: 0, monthly: rest, account_id: acc, sort: Store.goals().length });
    Store.setSetting("earmarkrest", { ...earmarkRests(), [income.id]: { goal: id, from: todayYm() } }, `Nytt sparemål «${name}»`);
  });
  return id;
}
// Called after the bank is logged and at start: the months the income came in
function fillRestGoals() {
  for (const [incomeId, link] of Object.entries(earmarkRests())) {
    const income = Store.item(incomeId);
    const bill = Store.item(earmarkOf(incomeId) || "");
    if (!income || !bill) continue;
    for (let ym = link.from; ym <= todayYm(); ym = shiftYm(ym, 1)) {
      const goal = Store.goals().find((g) => g.id === link.goal);
      if (!goal || Store.event(`rest:${goal.id}:${ym}`)) continue;
      const came = Store.actualsFor(ym).get(incomeId);
      if (!(came > 0)) continue;
      const rest = Math.round(came - monthly(bill, ym));
      if (rest > 0) Store.depositGoal(goal, rest, `${kr(rest)} til «${goal.name}»`, { id: `rest:${goal.id}:${ym}`, ...(ym < todayYm() ? { date: `${ym}-28` } : {}) });
    }
  }
}

function setAsideGroups() {
  const items = Store.items().filter((it) => !isHiddenPrivate(it) && it.kind === "expense" && activeIn(it, todayYm())
    || (it.once_date && it.once_date.slice(0, 7) > todayYm() && it.kind === "expense" && !isHiddenPrivate(it)));
  const accounts = Store.accounts();
  // Bills on a credit card are put aside like those on a spending account
  const credit = accounts.filter((a) => a.type === "credit");
  const spendingIds = new Set([...spendingAccounts(), ...credit].map((a) => a.id));
  const groups = [];
  for (const a of [...accounts.filter((a) => a.type === "bills"), ...spendingAccounts(), ...credit]) {
    if (!accountVisible(a)) continue;
    const own = items.filter((it) => accountOf(it) === a.id);
    // Bill accounts get everything; on a spending account only the big bills
    // need putting aside, the monthly ones are paid from the income directly
    const rows = own.map((it) => {
      const s = setAsideFor(it);
      if (spendingIds.has(a.id)) return s ? { it, ...s } : null;
      return s ? { it, ...s } : { it, perMonth: averageMonthly(it), saved: null };
    }).filter(Boolean).map((r) => {
      // Paid by earmarked money: only the rest is to be moved
      const by = earmarkedFor(r.it);
      const covered = Math.min(r.perMonth, by.reduce((sum, x) => sum + x.amount, 0));
      return covered > 0 ? { ...r, perMonth: r.perMonth - covered, covered, coveredBy: by.map((x) => x.it) } : r;
    }).filter((r) => r.perMonth > 0 || r.saved || r.covered);
    if (!rows.length) continue;
    groups.push({ a, rows, spending: spendingIds.has(a.id),
      perMonth: rows.reduce((s, r) => s + r.perMonth, 0),
      saved: rows.reduce((s, r) => s + (r.saved || 0), 0) });
  }
  return groups;
}

function renderSetAside() {
  const box = document.getElementById("setAside");
  const groups = setAsideGroups();
  document.getElementById("setAsideCard").hidden = !groups.length;
  if (!groups.length) return;
  const total = groups.reduce((s, g) => s + g.perMonth, 0);
  box.replaceChildren(
    el("div", { class: "due-summary" },
      el("span", {}, "Sett av hver måned ", el("strong", { text: kr(total) })),
      el("span", {}, "Bør stå nå ", el("strong", { text: kr(groups.reduce((s, g) => s + g.saved, 0)) }))),
    ...groups.map((g) => el("details", { class: "setaside-group", open: setAsideOpen.has(g.a.id) || null,
      ontoggle: (e) => { if (e.target.open) setAsideOpen.add(g.a.id); else setAsideOpen.delete(g.a.id); } },
      el("summary", { class: "setaside-head", "data-nav": `setaside:${g.a.id}` },
        el("span", { class: "name" }, g.spending ? "Store regninger (egen sparekonto)" : g.a.name,
          g.spending ? null : accountNumberChip(g.a)),
        el("span", { class: "figures" },
          el("strong", { text: `${kr(g.perMonth)}/mnd` }),
          (() => {
            const c = !g.spending && featureOn("billcover") ? billCoverage(g.a) : null;
            if (c?.short) return el("span", { class: "bad-text", text: `mangler ${kr(c.short)}` });
            return g.saved ? el("span", { class: "muted", text: `bør stå ${kr(g.saved)}` }) : null;
          })())),
      g.spending ? null : billCoverageBox(g.a),
      ...g.rows.flatMap((r) => [el("button", {
        type: "button", class: "setaside-row", "data-nav": `setaside:${g.a.id}:${r.it.id}`, "data-item": r.it.id,
        onclick: () => openItemDialog(Store.item(r.it.id)),
      },
        el("div", { class: "row-text" },
          el("div", { class: "row-name", text: r.it.name }),
          el("div", { class: "row-meta", text: r.saved !== null && r.saved !== undefined
            ? `${kr(r.saved)} av ${kr(r.target)} · trekkes ${monthShort(r.next)}`
            : r.once ? `${kr(r.target)} ${monthShort(r.next)}` : dueLabel(r.it) }),
          r.covered ? el("div", { class: "row-meta earmark-meta", text: `${kr(r.covered)} dekkes av ${r.coveredBy.map((it) => it.name).join(" og ")}` }) : null),
        r.saved !== null && r.saved !== undefined ? el("div", { class: "setaside-bar" },
          el("div", { style: `width:${Math.min(100, (r.saved / (r.target || 1)) * 100)}%` })) : null,
        el("div", { class: "row-amount", text: `${kr(r.perMonth)}/mnd` })),
      ...(r.coveredBy || []).map((inc) => earmarkRestLine(inc)).filter(Boolean)]))));
}

// Under a bill paid by earmarked money: what is left over, and its goal
function earmarkRestLine(income) {
  const rest = earmarkRest(income);
  if (!rest) return null;
  const link = restGoalOf(income.id);
  const goal = link && Store.goals().find((g) => g.id === link.goal);
  return el("div", { class: "earmark-rest muted small" },
    el("span", { text: goal ? `${kr(rest)}/mnd til overs fra ${income.name} spares i «${goal.name}»`
      : `${kr(rest)}/mnd til overs fra ${income.name} blir stående på kontoen` }),
    goal ? null : el("button", { type: "button", class: "btn-ghost small-btn", text: "Lag sparemål",
      onclick: () => {
        let id = null;
        // The goal and what has come in already: one undo step
        Store.batch(`Nytt sparemål «${restGoalName(income)}»`, () => { id = makeRestGoal(income); if (id) fillRestGoals(); });
        if (!id) return;
        render();
        showToast(`Sparemål «${restGoalName(income)}» laget`, () => undoSteps(1));
      } }));
}
const setAsideOpen = new Set();

// ---- Bill accounts: enough until the next payday? ----
// With a balance on a bill account: balance + transfers ticked off on the
// payday list since − the bills drawn before the next income. Short → a
// reminder with the amount to move.

function nextIncome(today) {
  const incomes = Store.items().filter((it) => it.kind === "income" && !isHiddenPrivate(it));
  return paymentsBetween(incomes, today, addDays(today, 62))[0] || null;
}

// Transfers to the account ticked off on payday lists after `date`
function transfersSince(a, date, today) {
  const incomes = Store.items().filter((it) => it.kind === "income" && !isHiddenPrivate(it));
  const g = setAsideGroups().find((x) => x.a.id === a.id && !x.spending);
  if (!g) return 0;
  const paydays = new Set(paymentsBetween(incomes, date, addDays(today, 1)).map((p) => p.date));
  return [...paydays].filter((d) => Store.setting(`paydaylist:${d}`)?.done?.includes(`acc:${a.id}`)).length * g.perMonth;
}

function billCoverage(a) {
  const balance = Store.setting(`balance:${a.id}`);
  if (!balance) return null;
  const today = isoDate(new Date());
  const next = nextIncome(today);
  const until = next ? next.date : addDays(today, 31);
  const from = balance.date <= today ? balance.date : today;
  const items = Store.items().filter((it) => !isHiddenPrivate(it) && it.kind === "expense" && accountOf(it) === a.id);
  const bills = paymentsBetween(items, from, until);
  const need = bills.reduce((s, b) => s + b.amount, 0);
  const moved = transfersSince(a, balance.date, today);
  const left = Math.round(balance.amount + moved - need);
  return { balance, bills, need, moved, left, next, until, short: left < 0 ? -left : 0 };
}

// A spending account that has the money to spare, to move it from
function coverSource(amount) {
  return spendingAccounts().filter(accountVisible).map((a) => ({ a, f: paydayFigures(a) }))
    .filter(({ f }) => f.left !== null && f.left >= amount)
    .sort((x, y) => y.f.left - x.f.left)[0]?.a || null;
}

function billCoverageWarnings() {
  if (typeof featureOn === "function" && !featureOn("billcover")) return [];
  return Store.accounts().filter((a) => a.type === "bills" && !a.hidden && accountVisible(a))
    .map((a) => ({ a, c: billCoverage(a) })).filter(({ c }) => c && c.short > 0);
}

// The money moved: both balances follow, keeping their dates (the bills
// after them are still counted)
function coverMoved(a, c, from) {
  const label = `Overførte ${kr(c.short)} til ${a.name}`;
  Store.batch(label, () => {
    Store.setSetting(`balance:${a.id}`, { ...c.balance, amount: c.balance.amount + c.short }, label);
    const fb = from && Store.setting(`balance:${from.id}`);
    if (fb) Store.setSetting(`balance:${from.id}`, { ...fb, amount: fb.amount - c.short }, label);
  });
  showToast(label, () => undoSteps(1));
  render();
}

function balanceInput(a, onSaved) {
  const key = `balance:${a.id}`;
  const b = Store.setting(key);
  return el("input", {
    type: "text", inputmode: "numeric", class: "amount-input", id: `balance-${a.id || "default"}`,
    value: b ? String(b.amount) : "", placeholder: "Saldo",
    "data-focus-key": key, "aria-label": `Saldo på ${a.name}`,
    onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
    onchange: (e) => {
      const amount = parseAmount(e.target.value);
      if (Number.isNaN(amount)) { e.target.classList.add("invalid"); return; }
      Store.setSetting(key, amount === null ? null : { amount, date: isoDate(new Date()), at: Date.now() }, `Saldo på ${a.name}`);
      onSaved?.();
      rerenderKeepingFocus();
    },
  });
}

// Balance field and coverage line inside a bill account's set-aside group
function billCoverageBox(a) {
  if (typeof featureOn === "function" && !featureOn("billcover")) return null;
  const c = billCoverage(a);
  const input = balanceInput(a, () => setAsideOpen.add(a.id));
  const today = isoDate(new Date());
  const age = c ? daysBetween(c.balance.date, today) : null;
  const when = c?.next ? `før ${c.next.it.name} ${shortDate(c.next.date)}` : "den neste måneden";
  let line;
  if (!c) line = el("span", { class: "muted", text: "Skriv inn saldoen, så sier appen fra hvis den ikke rekker til trekkene før neste lønning." });
  else if (c.short) {
    const from = coverSource(c.short);
    line = el("span", { class: "cover-line bad-text" },
      `Mangler ${kr(c.short)} ${when}${from ? ` – overfør fra ${from.name}` : ""}. `,
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Har overført",
        onclick: () => coverMoved(a, c, from) }));
  } else {
    line = el("span", { class: "cover-line good-text", text: `Dekker ${kr(c.need)} i trekk ${when} – ${kr(c.left)} til overs` });
  }
  return el("div", { class: "balance-row cover-row", "data-nav": `cover:${a.id}` },
    el("label", { for: input.id, text: "Saldo nå" }), input,
    age !== null ? el("span", { class: "muted", text: age === 0 ? "Oppdatert i dag" : `Oppdatert ${shortDate(c.balance.date)}` }) : null,
    line);
}

function showCoverage(a) {
  setTab("overview");
  setAsideOpen.add(a.id);
  render();
  document.querySelector(`[data-nav="cover:${CSS.escape(a.id)}"]`)?.scrollIntoView({ block: "center" });
}

// ---- Savings goals ----

function goalVisible(g) {
  if (personFilter === "all") return true;
  if (personFilter === "shared") return !g.person_id;
  return g.person_id === personFilter;
}

// Progress text: when it's reached at the planned pace, or what it takes
// to reach it by the deadline
function goalStatus(g) {
  const left = Math.max(0, g.target - g.saved);
  if (!left) return { text: "Nådd! \u{1F389}", done: true };
  const parts = [];
  let behind = false;
  if (g.monthly > 0) {
    const months = Math.ceil(left / g.monthly);
    parts.push(`nådd ca. ${monthShort(shiftYm(todayYm(), months))}`);
  }
  if (g.deadline) {
    const months = Math.max(1, monthDiff(todayYm(), g.deadline));
    const need = Math.ceil(left / months);
    behind = g.monthly < need;
    parts.push(`${kr(need)}/mnd for å nå det innen ${monthShort(g.deadline)}`);
  }
  if (!parts.length) parts.push(`${kr(left)} igjen`);
  return { text: parts.join(" · "), behind };
}

// What a goal with a deadline needs per month from now on, worked out again
// as you get ahead or fall behind. With «goalpace» on it is the amount the
// payday list and the overview use.
function goalNeed(g) {
  if (!g.deadline || g.saved >= g.target) return null;
  return Math.ceil((g.target - g.saved) / Math.max(1, monthDiff(todayYm(), g.deadline)));
}
function goalPaceOn() {
  return typeof featureOn !== "function" || featureOn("goalpace");
}
function goalMonthly(g) {
  if (g.saved >= g.target) return 0;
  return (goalPaceOn() ? goalNeed(g) : null) ?? (g.monthly || 0);
}
function goalPaceButton(g) {
  const need = goalPaceOn() ? goalNeed(g) : null;
  if (need === null || Math.abs(need - (g.monthly || 0)) < Math.max(50, need * 0.05)) return null;
  return el("button", { type: "button", class: "btn-ghost small-btn goal-pace", text: `Bruk ${kr(need)}/mnd`,
    title: "Månedsbeløpet som når målet innen fristen",
    onclick: () => {
      const label = `${g.name}: ${kr(need)}/mnd`;
      Store.saveGoal({ ...g, monthly: need }, label);
      showToast(label, () => undoSteps(1));
      render();
    } });
}

function renderGoals() {
  const sorters = [["name", "Navn", byName],
    ["near", "Nærmest målet", byAmountDesc((g) => (g.target > 0 ? Math.min(1, g.saved / g.target) : null))],
    ["saved", "Mest spart", byAmountDesc((g) => g.saved)]];
  const goals = sortedBy("goals", Store.goals().filter(goalVisible), sorters);
  const box = document.getElementById("goalList");
  if (!goals.length) {
    box.replaceChildren(el("p", { class: "muted small", text:
      "Ingen sparemål ennå. En buffer, en ferie eller noe du drømmer om – legg det inn, så ser du hvor langt du har kommet." }));
    return;
  }
  box.replaceChildren(...[goals.length > 1 ? sortToggle("goals", sorters) : null, ...goals.map((g) => {
    const st = goalStatus(g);
    return el("div", { class: `goal-row${st.done ? " done" : st.behind ? " behind" : ""}`, "data-nav": `goal:${g.id}` },
      el("button", { type: "button", class: "goal-main item-main", onclick: () => openGoalDialog(g) },
        el("div", { class: "row-name", text: g.name }),
        el("div", { class: "row-meta", text: `${kr(g.saved)} av ${kr(g.target)}${g.monthly ? ` · ${kr(g.monthly)}/mnd` : ""} · ${st.text}` }),
        (() => {
          const from = Object.entries(earmarkRests()).find(([, r]) => r.goal === g.id);
          const inc = from && Store.item(from[0]);
          return inc ? el("div", { class: "row-meta", text: `Fylles av seg selv med resten fra ${inc.name}` }) : null;
        })(),
        g.account_id && Store.accounts().find((a) => a.id === g.account_id)
          ? el("div", { class: "row-meta" }, `på ${Store.accounts().find((a) => a.id === g.account_id).name}`, accountNumberChip(Store.accounts().find((a) => a.id === g.account_id))) : null),
      el("button", {
        type: "button", class: "btn-ghost small-btn", text: "Sett inn",
        onclick: () => {
          const amount = parseAmount(prompt(`Hvor mye satte du inn på «${g.name}»?`, g.monthly ? String(g.monthly) : "") ?? "");
          if (amount === null || Number.isNaN(amount)) return;
          const points = depositToGoal(g, amount, `Satt inn ${kr(amount)} på «${g.name}»`);
          showToast(`${kr(amount)} satt inn på «${g.name}»${pointsText(points)}`, () => { undoSteps(1); });
          render();
        },
      }),
      el("div", { class: "goal-track" }, el("div", { style: `width:${Math.min(100, (g.saved / (g.target || 1)) * 100)}%` })),
      goalPaceButton(g));
  })].filter(Boolean));
}

const goalDialog = document.getElementById("goalDialog");
let editingGoal = null;

function openGoalDialog(goal) {
  editingGoal = goal;
  const people = Store.people();
  const sel = document.getElementById("gPerson");
  sel.replaceChildren(el("option", { value: "", text: "Felles" }), ...people.map((p) => el("option", { value: p.id, text: p.name })));
  document.getElementById("goalPersonField").hidden = !people.length;
  document.getElementById("goalDialogTitle").textContent = goal ? "Rediger sparemål" : "Nytt sparemål";
  document.getElementById("gName").value = goal?.name || "";
  document.getElementById("gTarget").value = goal ? String(goal.target) : "";
  document.getElementById("gSaved").value = goal ? String(goal.saved) : "";
  document.getElementById("gMonthly").value = goal?.monthly ? String(goal.monthly) : "";
  document.getElementById("gDeadline").value = goal?.deadline || "";
  sel.value = goal?.person_id || defaultPerson() || "";
  const savings = [...savingsAccounts()];
  // A goal kept on another account (the rest of earmarked money) keeps it
  const own = goal?.account_id && Store.accounts().find((a) => a.id === goal.account_id);
  if (own && !savings.some((a) => a.id === own.id)) savings.push(own);
  const accSel = document.getElementById("gAccount");
  accSel.replaceChildren(el("option", { value: "", text: "Ingen valgt" }), ...savings.map((a) => el("option", { value: a.id, text: a.name })));
  accSel.value = goal?.account_id && savings.some((a) => a.id === goal.account_id) ? goal.account_id : "";
  document.getElementById("goalAccountField").hidden = !savings.length;
  document.getElementById("deleteGoalBtn").hidden = !goal;
  updateGoalHint();
  renderGoalDeposits(goal);
  goalDialog.showModal();
  if (!goal) document.getElementById("gName").focus();
}

function readGoalForm() {
  return {
    ...(editingGoal || { sort: Store.goals().length }),
    name: document.getElementById("gName").value,
    target: parseAmount(document.getElementById("gTarget").value),
    saved: parseAmount(document.getElementById("gSaved").value) ?? 0,
    monthly: parseAmount(document.getElementById("gMonthly").value) ?? 0,
    deadline: document.getElementById("gDeadline").value || null,
    person_id: document.getElementById("gPerson").value || null,
    account_id: document.getElementById("gAccount").value || null,
  };
}

function updateGoalHint() {
  const g = readGoalForm();
  document.getElementById("goalHint").textContent =
    g.target > 0 && !Number.isNaN(g.saved) && !Number.isNaN(g.monthly) ? goalStatus(g).text : "";
}

function initGoals() {
  document.getElementById("addGoalBtn").addEventListener("click", () => openGoalDialog(null));
  document.getElementById("cancelGoalBtn").addEventListener("click", () => goalDialog.close());
  for (const id of ["gTarget", "gSaved", "gMonthly", "gDeadline"]) {
    document.getElementById(id).addEventListener("input", updateGoalHint);
  }
  document.getElementById("goalForm").addEventListener("submit", (e) => {
    const g = readGoalForm();
    if (!g.name.trim() || !(g.target > 0) || Number.isNaN(g.saved) || Number.isNaN(g.monthly)) {
      e.preventDefault();
      alert(g.name.trim() ? "Målet må være et beløp, og «spart» og «per måned» må være tall." : "Gi sparemålet et navn.");
      return;
    }
    Store.saveGoal(g);
    render();
  });
  document.getElementById("deleteGoalBtn").addEventListener("click", () => {
    const g = editingGoal;
    goalDialog.close();
    Store.deleteGoal(g.id);
    showToast(`Slettet sparemål «${g.name}»`, () => { undoSteps(1); });
    render();
  });
}

// ---- Year overview ----
// Income and expenses per month as paired bars: entered amounts for months
// that have started, the budget (lighter) for the rest. Teal/blue pass the
// colour-blindness check in both themes; a legend and a table back them up.

const SVG_NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, v);
  node.append(...children.filter(Boolean));
  return node;
}

function yearFigures(year) {
  return Array.from({ length: 12 }, (_, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, "0")}`;
    if (beforeStart(ym)) return { ym, started: true, before: true, income: 0, expense: 0 };
    if (ym === todayYm()) {
      const f = forecast(monthItems(ym), Store.actualsFor(ym), ym);
      return { ym, started: true, expected: true, income: f.income, expense: f.expense };
    }
    const t = totals(monthItems(ym), Store.actualsFor(ym), ym);
    const started = monthStarted(ym);
    return { ym, started, income: started ? t.incomeActual : t.incomeBudget, expense: started ? t.expenseActual : t.expenseBudget };
  });
}

function renderYear() {
  const year = viewYm.slice(0, 4);
  const months = yearFigures(year);
  const sum = (k) => months.reduce((s, m) => s + m[k], 0);
  document.getElementById("yearTitle").textContent = `Året ${year}`;
  const box = document.getElementById("yearChart");
  const W = 600, H = 200, top = 10, bottom = 22, left = 4;
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expense]));
  const slot = (W - left) / 12;
  const bw = Math.min(16, (slot - 10) / 2);
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const tip = el("div", { class: "chart-tip", hidden: true });
  const show = (m, x) => {
    tip.replaceChildren(
      el("strong", { text: `${monthTitle(m.ym)}${m.expected ? " (ventet)" : m.started ? "" : " (budsjett)"}` }),
      ...(m.before ? [el("div", { text: "Før du begynte – telles ikke" })] : [
      el("div", {}, el("span", { class: "sw sw-in" }), `Inntekt ${kr(m.income)}`),
      el("div", {}, el("span", { class: "sw sw-out" }), `Utgifter ${kr(m.expense)}`),
      el("div", { text: `Til overs ${kr(m.income - m.expense)}` })]));
    tip.hidden = false;
    // Keep the box inside the card: hang it to the right of the column in the
    // first half, to the left in the second
    const pct = (x / W) * 100;
    tip.style.left = pct < 50 ? `${pct}%` : "auto";
    tip.style.right = pct < 50 ? "auto" : `${100 - pct}%`;
  };
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "year-svg", role: "img",
    "aria-label": `Inntekt og utgifter per måned i ${year}` },
    svg("line", { x1: left, x2: W, y1: y(0), y2: y(0), class: "axis" }),
    svg("line", { x1: left, x2: W, y1: y(max), y2: y(max), class: "grid" }),
    svg("text", { x: W, y: y(max) - 3, class: "tick", "text-anchor": "end" }, document.createTextNode(kr(max))),
    ...months.map((m, i) => {
      const cx = left + slot * (i + 0.5);
      // Bars with rounded tops anchored to the baseline, 2px apart
      const bar = (v, x, cls) => {
        const h = Math.max(0, y(0) - y(v));
        const r = Math.min(4, h, bw / 2);
        return svg("path", { class: cls, d: `M${x},${y(0)} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z` });
      };
      return svg("g", { class: `month-col${m.started ? "" : " planned"}${m.ym === todayYm() ? " now" : ""}${m.ym === viewYm ? " viewing" : ""}` },
        svg("rect", { class: "hit", x: cx - slot / 2, y: 0, width: slot, height: H }),
        bar(m.income, cx - bw - 1, "bar-in"),
        bar(m.expense, cx + 1, "bar-out"),
        svg("text", { x: cx, y: H - 6, class: "tick", "text-anchor": "middle" }, document.createTextNode(CSV_MONTHS[i])));
    }));
  chart.querySelectorAll(".month-col").forEach((g, i) => {
    g.addEventListener("mouseenter", () => show(months[i], left + slot * (i + 0.5)));
    g.addEventListener("mouseleave", () => { tip.hidden = true; });
    g.addEventListener("click", () => { viewYm = months[i].ym; render(); });
  });
  const table = el("details", { class: "year-table", open: yearTableOpen || null,
    ontoggle: (e) => { yearTableOpen = e.target.open; } },
    el("summary", { "data-nav": "year:table", text: "Vis som tabell" }),
    el("div", { class: "year-rows" },
      el("div", { class: "year-row head" }, el("span", { text: "Måned" }), el("span", { text: "Inn" }), el("span", { text: "Ut" }), el("span", { text: "Til overs" })),
      ...months.map((m) => el("button", { type: "button", class: `year-row${m.started ? "" : " planned"}`, "data-nav": `year:${m.ym}`,
        onclick: () => { viewYm = m.ym; render(); } },
        el("span", { text: `${MONTH_NAMES[Number(m.ym.slice(5)) - 1]}${m.started ? "" : "*"}` }),
        ...(m.before ? ["–", "–", "–"].map((text) => el("span", { class: "muted", text })) : [
          el("span", { text: kr(m.income) }), el("span", { text: kr(m.expense) }),
          el("span", { class: m.income - m.expense >= 0 ? "good-text" : "bad-text", text: kr(m.income - m.expense) })]))),
      el("p", { class: "muted small", text: `* budsjett – måneden har ikke startet${months.some((m) => m.before) ? ". – før du begynte, telles ikke" : ""}` })));
  box.replaceChildren(
    el("div", { class: "due-summary" },
      el("span", {}, "Inn ", el("strong", { text: kr(sum("income")) })),
      el("span", {}, "Ut ", el("strong", { text: kr(sum("expense")) })),
      el("span", {}, "Til overs ", el("strong", { class: sum("income") >= sum("expense") ? "good-text" : "bad-text", text: kr(sum("income") - sum("expense")) }))),
    el("div", { class: "chart-legend" },
      el("span", {}, el("span", { class: "sw sw-in" }), "Inntekt"),
      el("span", {}, el("span", { class: "sw sw-out" }), "Utgifter"),
      el("span", { class: "muted" }, el("span", { class: "sw sw-planned" }), "lysere = budsjett")),
    el("div", { class: "chart-wrap" }, chart, tip),
    table);
}
let yearTableOpen = false;

// ---- Subscription review ----
// Items marked «review» are asked about twice a year: still in use? «Si opp»
// sets the last month (end_ym); after that the item no longer counts.

const REVIEW_DAYS = 182;

function isSubscriptionCategory(category) {
  return /abonnement/i.test(category || "");
}
function needsReview(it) {
  if (!it.review || it.synthetic || isHiddenPrivate(it) || it.end_ym || it.kind !== "expense") return false;
  return !it.reviewed_at || daysBetween(it.reviewed_at, isoDate(new Date())) >= REVIEW_DAYS;
}
function endedLabel(it) {
  if (!it.end_ym) return "";
  return it.end_ym < todayYm() ? `sagt opp, siste ${monthShort(it.end_ym)}` : `sagt opp – siste trekk ${monthShort(it.end_ym)}`;
}

// Cancel: the last month paid is this month if it's already drawn, else the previous one
function cancelItem(it, lastYm) {
  Store.saveItem({ ...Store.item(it.id), end_ym: lastYm });
  showToast(`«${it.name}» sagt opp – teller ikke etter ${monthShort(lastYm)}`, () => undoSteps(1));
  render();
}
function resumeItem(it) {
  Store.saveItem({ ...Store.item(it.id), end_ym: null, reviewed_at: isoDate(new Date()) });
  render();
}
function lastPaidMonth(it) {
  const ym = todayYm();
  const drawn = !it.due_day || new Date().getDate() >= dueDayIn(it, ym);
  return drawn ? ym : shiftYm(ym, -1);
}

const reviewCancelling = new Set(); // items showing the "last month" choice
function renderReview() {
  const due = filteredItems().filter(needsReview).slice(0, 4);
  const card = document.getElementById("reviewCard");
  card.hidden = !due.length;
  if (!due.length) return;
  document.getElementById("reviewList").replaceChildren(...due.map((it) => {
    const actions = reviewCancelling.has(it.id)
      ? (() => {
        const sel = el("select", { "aria-label": "Siste måned du betaler" },
          ...[0, 1, 2].map((n) => {
            const ym = shiftYm(lastPaidMonth(it), n);
            return el("option", { value: ym, text: `Siste trekk ${monthShort(ym)}` });
          }));
        return [sel,
          el("button", { type: "button", class: "btn-danger small-btn", text: "Si opp",
            onclick: () => { reviewCancelling.delete(it.id); cancelItem(it, sel.value); } }),
          el("button", { type: "button", class: "btn-ghost small-btn", text: "Avbryt",
            onclick: () => { reviewCancelling.delete(it.id); render(); } })];
      })()
      : [el("button", { type: "button", class: "btn-primary small-btn", text: "Ja, beholder",
          onclick: () => { Store.saveItem({ ...Store.item(it.id), reviewed_at: isoDate(new Date()) }); render(); } }),
        el("button", { type: "button", class: "btn-ghost small-btn", text: "Si opp",
          onclick: () => { reviewCancelling.add(it.id); render(); } })];
    return el("div", { class: "review-row", "data-nav": `review:${it.id}`, "data-item": it.id },
      el("div", { class: "row-text" },
        el("div", { class: "row-name", text: it.name }),
        el("div", { class: "row-meta", text: `${kr(amountAt(it, todayYm()))} ${freqLabel(it)} · ${kr(averageMonthly(it) * 12)} i året` })),
      el("div", { class: "review-actions" }, ...actions));
  }));
}

// ---- Reminders ----
// Shown when the app opens: bills in the next few days, income to enter
// today, one-offs coming up, a balance that's getting old. The count also
// goes on the app icon where the platform supports it.

function relDay(iso, today) {
  const n = daysBetween(today, iso);
  return n === 0 ? "i dag" : n === 1 ? "i morgen" : n === -1 ? "i går" : shortDate(iso);
}

function reminders() {
  const today = isoDate(new Date());
  const items = filteredItems().filter((it) => !it.synthetic);
  const out = [];
  const acts = Store.actualsFor(todayYm());
  // Income that came today and needs its amount entered
  for (const p of paymentsBetween(items.filter((it) => it.kind === "income" && it.type === "variable"), addDays(today, -1), addDays(today, 1))) {
    const entered = p.it.interval_days ? acts.payments.get(p.it.id)?.has(p.day) : acts.has(p.it.id);
    if (!entered) out.push({ kind: "income", it: p.it, text: `${p.it.name} kommer ${relDay(p.date, today)} – før inn beløpet`, focus: true });
  }
  // Bills per day: one line each, or one line for the whole day when there are several
  const bills = paymentsBetween(items.filter((it) => it.kind === "expense"), addDays(today, -1), addDays(today, 4));
  for (const [date, list] of groupBy(bills, (p) => p.date)) {
    const sum = list.reduce((s, p) => s + p.amount, 0);
    const approx = list.some((p) => p.estimate) ? "≈ " : "";
    if (list.length === 1) {
      out.push({ kind: "bill", it: list[0].it, text: `${list[0].it.name} trekkes ${relDay(date, today)}`, amount: approx + kr(sum) });
    } else {
      const names = list.map((p) => p.it.name);
      out.push({ kind: "bill", plan: true, text: `${list.length} regninger trekkes ${relDay(date, today)}`,
        meta: names.length > 4 ? `${names.slice(0, 3).join(", ")} og ${names.length - 3} til` : `${names.slice(0, -1).join(", ")} og ${names.at(-1)}`,
        amount: approx + kr(sum) });
    }
  }
  for (const p of paymentsBetween(items.filter((it) => it.once_date), addDays(today, 3), addDays(today, 8))) {
    out.push({ kind: "once", it: p.it, text: `${p.it.name} ${p.it.kind === "income" ? "kommer" : "trekkes"} ${relDay(p.date, today)}`, amount: kr(p.amount) });
  }
  if (monthCloseDue()) {
    const m = monthSummary(closeYm());
    const name = MONTH_NAMES[Number(closeYm().slice(5)) - 1];
    out.push({ kind: "close", close: true, text: `Avslutt ${name} – fem minutter`,
      meta: `${name[0].toUpperCase()}${name.slice(1)} endte på ${m.result >= 0 ? "+" : "−"}${kr(Math.abs(m.result))}${m.over.length ? ` · over budsjett: ${m.over.map((x) => x.it.name).join(", ")}` : ""}` });
  }
  if (receiptQueueCount) {
    out.push({ kind: "receipt", receipt: true,
      text: `${receiptQueueCount} ${receiptQueueCount === 1 ? "kvittering venter" : "kvitteringer venter"} på godkjenning` });
  }
  if (typeof bankReminders === "function") out.push(...bankReminders());
  if (typeof unpaidInvoiceReminders === "function") out.push(...unpaidInvoiceReminders(today));
  const imp = importReminder(today);
  if (imp) out.push({ kind: "import", importFile: true, text: imp.text, meta: imp.meta });
  for (const { a, c } of billCoverageWarnings()) {
    out.push({ kind: "cover", cover: a, text: `${a.name} mangler ${kr(c.short)} før ${c.next ? relDay(c.next.date, today) : "neste lønning"}`,
      meta: `${c.bills.length} trekk på ${kr(c.need)}, saldo ${kr(c.balance.amount + c.moved)}`, amount: `−${kr(c.short)}` });
  }
  for (const a of spendingAccounts().filter(accountVisible)) {
    const b = Store.setting(`balance:${a.id}`);
    if (b && daysBetween(b.date, today) > BALANCE_FRESH_DAYS) {
      out.push({ kind: "balance", text: `Saldoen på ${a.name} er ${daysBetween(b.date, today)} dager gammel`, account: a });
    }
  }
  return out;
}

// Once the bank import is in use: a nudge when the last file is more than
// ten days old, or the pay has come since. The button opens the file picker.
// Silent when the bank feed fetches every spending account this device shows.
const IMPORT_REMIND_DAYS = 10;
function importReminder(today) {
  if (typeof featureOn === "function" && !featureOn("importremind")) return null;
  const last = Store.setting("last_import");
  if (!last) return null;
  const accounts = spendingAccounts().filter(accountVisible);
  if (typeof bankFeed === "function" && accounts.every((a) => !a.implicit && bankFeed(a.id))) return null;
  const date = last.csvDate || last.date;
  const age = daysBetween(date, today);
  const pay = currentPayday();
  const paid = pay && pay.date > date;
  if (age <= IMPORT_REMIND_DAYS && !paid) return null;
  return { text: paid ? `${pay.it.name} er kommet – importer fra banken` : `Importer fra banken – ${age} dager siden sist`,
    meta: `Sist importert ${shortDate(date)}, med trekk til ${shortDate(last.csvUpto || last.upto)}` };
}

function renderSoon() {
  const list = reminders();
  const reviews = filteredItems().filter(needsReview).length;
  updateBadge(list.filter((r) => r.kind !== "balance" && r.kind !== "import").length + reviews);
  const card = document.getElementById("soonCard");
  card.hidden = !list.length;
  if (!list.length) return;
  document.getElementById("soonList").replaceChildren(...list.map((r, i) => el("button", {
    type: "button", class: `soon-row is-${r.kind}`, "data-nav": `soon:${i}`,
    onclick: () => {
      if (r.receipt) { openNextQueuedReceipt(); return; }
      if (r.bankReview) { openBankReview(r.bankReview); return; }
      if (r.bankLogin) {
        setTab("settings");
        const card = document.getElementById("bankCard");
        card?.classList.remove("folded");
        card?.scrollIntoView({ block: "start" });
        return;
      }
      if (r.cover) { showCoverage(r.cover); return; }
      if (r.unlinkedPayments) { openUnlinkedPayments(); return; }
      if (r.invoiceItem) {
        openItemDialog(r.invoiceItem);
        document.getElementById("invoiceSection").open = true;
        return;
      }
      if (r.importFile) { document.getElementById("bankFile").click(); return; }
      if (r.close) { setTab("spar"); document.getElementById("closeCard")?.scrollIntoView({ block: "start" }); return; }
      if (r.focus) {
        const input = document.querySelector(`#missingList [data-focus-key^="missing:${CSS.escape(r.it.id)}"]`);
        if (input) { input.scrollIntoView({ block: "center" }); input.focus(); return; }
      }
      if (r.account) {
        const input = document.getElementById(`balance-${r.account.id || "default"}`);
        const row = input?.closest("details");
        if (row) { row.open = true; paydayAccountsOpen.add(r.account.id); }
        input?.scrollIntoView({ block: "center" });
        input?.focus();
        input?.select();
        return;
      }
      if (r.plan) {
        document.querySelector(".due-card")?.scrollIntoView({ block: "start" });
        return;
      }
      if (r.it) openItemDialog(Store.item(r.it.id));
    },
  },
    el("span", { class: "soon-dot" }),
    el("span", { class: "soon-text" }, r.text, r.meta ? el("span", { class: "soon-meta", text: r.meta }) : null),
    r.amount ? el("span", { class: "soon-amount", text: r.amount }) : null)));
}

function updateBadge(count) {
  if (!("setAppBadge" in navigator)) return;
  (count ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
}

// ---- Getting the figures right ----

// A list at the top of the overview until the basics are in place: the start
// month, an income with a date, a balance and the amounts still to confirm.
// Nothing is marked unsure without the user ticking it.

let pickingUnsure = null; // Set of item ids while choosing which are unsure
let showAllUnsure = false;

function confirmableItems() {
  return Store.items().filter((it) => !isHiddenPrivate(it) && !isArchived(it));
}

// The amount that applies now: the latest price change, else the item's own
function confirmAmount(it, amount) {
  const label = `Bekreftet ${it.name}: ${money(it, amount)}`;
  Store.batch(label, () => {
    if (amount !== amountAtFx(it, todayYm())) {
      const change = Store.priceChangesFor(it.id).filter((c) => c.from_ym <= todayYm()).at(-1);
      if (change) Store.setPriceChange(it.id, change.from_ym, amount);
      else Store.saveItem({ ...Store.item(it.id), amount });
    }
    Store.saveItem({ ...Store.item(it.id), unsure: 0 });
  });
  showToast(label, () => undoSteps(1));
  render();
}

function unsurePicker(items) {
  return [
    el("p", { class: "muted small", text: "Kryss av beløpene du ikke har ekte tall for ennå." }),
    ...items.map((it) => el("label", { class: "type-suggest-row" },
      el("input", { type: "checkbox", checked: pickingUnsure.has(it.id) || null,
        onchange: (e) => { if (e.target.checked) pickingUnsure.add(it.id); else pickingUnsure.delete(it.id); } }),
      el("span", { class: "name", text: it.name }),
      el("span", { class: "muted", text: kr(amountAt(it, todayYm())) }))),
    el("div", { class: "type-suggest-actions" },
      el("button", { type: "button", class: "btn-primary small-btn", text: "Lagre",
        onclick: () => {
          const picked = pickingUnsure;
          pickingUnsure = null;
          const label = "Valgte usikre beløp";
          Store.batch(label, () => {
            for (const it of items) {
              if (!!it.unsure !== picked.has(it.id)) Store.saveItem({ ...Store.item(it.id), unsure: picked.has(it.id) ? 1 : 0 });
            }
            Store.setSetting("getright_reviewed", true);
          });
          showToast(label, () => undoSteps(1));
          render();
        } }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Avbryt", onclick: () => { pickingUnsure = null; render(); } })),
  ];
}

// What a monthly item has actually cost lately (invoices, the bank, purchases;
// not amounts typed in), over the last six months: the month's amount for one
// month, else the average. Null if nothing is seen.
const OBSERVED_FROM = { invoices: "fra fakturaen", bank: "fra banken", purchases: "fra kjøpene" };
function observedAmount(it, now = todayYm()) {
  if (it.currency || it.interval_days || it.once_date || (it.frequency || 1) !== 1) return null;
  const months = [];
  for (let i = 0; i < 6; i++) {
    const ym = shiftYm(now, -i);
    const acts = Store.actualsFor(ym);
    const src = acts.source.get(it.id);
    const auto = src && src !== "manual";
    const v = auto ? acts.computed.get(it.id) : acts.purchases.get(it.id)?.sum;
    if (v > 0) months.push({ ym, v, src: auto ? src : "purchases" });
  }
  if (!months.length) return null;
  const amount = Math.round(months.reduce((s, m) => s + m.v, 0) / months.length);
  const from = months.length === 1 ? `${OBSERVED_FROM[months[0].src]} for ${monthYear(months[0].ym)}` : `snitt av ${months.length} måneder`;
  return { amount, from };
}

function unsureRow(it) {
  // An item with no amount yet: start from what it has actually cost
  const current = it.currency ? amountAtFx(it, todayYm()) : amountAt(it, todayYm());
  const seen = observedAmount(it);
  const input = el("input", { type: "text", inputmode: it.currency ? "decimal" : "numeric", class: "amount-input",
    value: String(!current && seen ? seen.amount : current).replace(".", ","),
    "data-focus-key": `confirm:${it.id}`, "aria-label": `Beløp for ${it.name}` });
  return el("div", { class: "get-right-amount", "data-nav": `confirm:${it.id}`, "data-item": it.id },
    el("span", { class: "row-text" }, el("span", { class: "row-name", text: it.name }),
      el("span", { class: "row-meta", text: [
        // An item in a foreign currency: the amount is in it, so say which, and what it is in kroner
        it.currency ? `i ${FX_CURRENCIES[it.currency]?.name || it.currency} (${it.currency})` : "",
        it.interval_days ? "per utbetaling" : it.once_date ? "én gang" : freqLabel(it),
        it.currency ? `≈ ${kr(amountAt(it, todayYm()))}` : "",
        seen ? `${kr(seen.amount)} ${seen.from}` : ""].filter(Boolean).join(" · ") })),
    it.currency ? el("span", { class: "fx-prefix", text: FX_CURRENCIES[it.currency]?.symbol.trim() || it.currency }) : null,
    input,
    el("button", { type: "button", class: "btn-ghost small-btn", text: "Stemmer",
      onclick: () => {
        const amount = parseAmount(input.value, !!it.currency);
        if (amount === null || Number.isNaN(amount)) { input.classList.add("invalid"); return; }
        confirmAmount(it, amount);
      } }));
}

function renderGetRight() {
  const box = document.getElementById("getRight");
  const items = confirmableItems();
  const hidden = typeof featureOn === "function" && !featureOn("getright");
  if (hidden || Store.setting("getright_hidden") || !items.length) { box.replaceChildren(); return; }
  const unsure = items.filter((it) => it.unsure)
    .sort((a, b) => amountAt(b, todayYm()) / (b.frequency || 1) - amountAt(a, todayYm()) / (a.frequency || 1));
  const reviewed = !!Store.setting("getright_reviewed");
  const income = items.some((it) => it.kind === "income" && (it.due_day || it.anchor_date || it.once_date));
  const account = spendingByAge().find((a) => accountVisible(a)) || spendingByAge()[0];
  const balance = spendingAccounts().some((a) => Store.setting(`balance:${a.id}`));
  const done = [!!startYm(), income, balance, (reviewed || unsure.length > 0) && !unsure.length];
  if (done.every(Boolean)) { box.replaceChildren(); return; }
  const ym = todayYm();
  const action = (text, onclick, primary = false) =>
    el("button", { type: "button", class: `${primary ? "btn-primary" : "btn-ghost"} small-btn`, text, onclick });
  const step = (ok, text, hint, ...buttons) => el("li", { class: ok ? "done" : "" },
    el("span", {}, el("span", { class: "close-check", text: ok ? "✓" : "○" }), text),
    ok ? null : el("span", { class: "muted small close-hint", text: hint }),
    ok ? null : el("span", { class: "get-right-actions" }, ...buttons));
  const shown = showAllUnsure ? unsure : unsure.slice(0, 5);
  const amountsText = reviewed || unsure.length ? `${items.length - unsure.length} av ${items.length} beløp bekreftet` : "Si hvilke beløp som er usikre";
  box.replaceChildren(el("div", { class: "card get-right" },
    el("h2", {}, el("span", { text: "Få tallene på plass" })),
    ...(pickingUnsure ? unsurePicker(items) : [
      el("p", { class: "muted small", text: "Ta det i den rekkefølgen du vil. Tallene retter seg med en gang." }),
      el("ul", { class: "close-steps" },
        step(done[0], "Måneden du begynte", "Måneder før den telles ikke. Ingenting slettes.",
          action(`Start i ${MONTH_NAMES[Number(ym.slice(5)) - 1]}`, () => setStartYm(ym), true),
          action("Velg en annen", () => { setTab("settings"); const c = document.getElementById("startMonth"); openSettingsCardOf(c); c.scrollIntoView({ block: "center" }); c.focus(); })),
        step(done[1], "En inntekt med dag", "Da vet appen når pengene kommer.",
          action("Legg til inntekt", () => openItemDialog(null, { kind: "income", person_id: defaultPerson() }))),
        step(done[2], "Saldo på brukskontoen", "Det som står på kontoen nå.",
          action("Skriv inn saldo", () => {
            const input = account && document.getElementById(`balance-${account.id || "default"}`);
            const row = input?.closest(".payday-account");
            if (row) { row.open = true; row.closest(".payday-idle")?.setAttribute("open", ""); }
            input?.scrollIntoView({ block: "center" });
            input?.focus();
          })),
        step(done[3], amountsText, unsure.length ? "De største står først. Rett beløpet og trykk «Stemmer»." : "Kryss av dem du ikke har ekte tall for.",
          action("Velg usikre beløp", () => { pickingUnsure = new Set(unsure.map((it) => it.id)); render(); }, !reviewed && !unsure.length))),
      ...shown.map(unsureRow),
      unsure.length > shown.length ? action(`Vis ${unsure.length - shown.length} til`, () => { showAllUnsure = true; render(); }) : null,
      el("div", { class: "type-suggest-actions" },
        featureOn("onboarding") && !tourSeen() ? action("Vis meg rundt", startTour) : null,
        action("Skjul listen", () => {
          Store.setSetting("getright_hidden", true, "Skjulte «Få tallene på plass»");
          showToast("Listen er skjult", () => undoSteps(1));
          render();
        }))].filter(Boolean))));
}

function renderStartSetting() {
  const sel = document.getElementById("startMonth");
  const start = startYm();
  const yms = Array.from({ length: 24 }, (_, i) => shiftYm(todayYm(), -i));
  if (start && !yms.includes(start)) yms.push(start);
  sel.replaceChildren(el("option", { value: "", text: "Ikke satt – alle måneder telles" }),
    ...yms.map((ym) => el("option", { value: ym, text: monthTitle(ym) })));
  sel.value = start || "";
  sel.onchange = () => setStartYm(sel.value);
}

// ---- Overview ----

function renderOverview() {
  const items = monthItems(viewYm);
  const acts = Store.actualsFor(viewYm);
  const started = monthStarted(viewYm);
  const t = totals(items, acts, viewYm);

  const leftActual = t.incomeActual - t.expenseActual;
  const leftBudget = t.incomeBudget - t.expenseBudget;
  // The current month shows where it is heading; until the pay is entered the
  // figures so far are a loss every month
  const f = viewYm === todayYm() ? forecast(items, acts, viewYm) : null;
  const left = f ? f.left : started ? leftActual : leftBudget;
  const missing = started && !f && !beforeStart(viewYm) ? missingIn(viewYm) : 0;
  const goalsMonthly = Store.goals().filter(goalVisible)
    .reduce((s, g) => s + goalMonthly(g), 0);
  const card = (cls, label, value, sub) =>
    el("div", { class: `stat ${cls}` },
      el("div", { class: "stat-label", text: label }),
      el("div", { class: "stat-value", text: `${f ? "≈ " : ""}${kr(value)}` }),
      el("div", { class: "stat-sub", text: sub }));

  document.getElementById("summaryCards").replaceChildren(
    card(left >= 0 ? "stat-left good" : "stat-left bad", f ? "Til overs, ventet" : "Til overs", left,
      [f ? `ført så langt: ${kr(leftActual)}` : started ? `budsjett ${kr(leftBudget)}` : "etter budsjett",
        missing ? `${missing} beløp mangler` : "",
        goalsMonthly ? `${kr(left - goalsMonthly)} etter sparemål` : ""].filter(Boolean).join(" · ")),
    card("stat-income", f ? "Inntekt, ventet" : "Inntekt", f ? f.income : started ? t.incomeActual : t.incomeBudget,
      f ? `ført ${kr(t.incomeActual)}` : started ? `av ${kr(t.incomeBudget)} budsjett` : "budsjett"),
    card("stat-expense", f ? "Utgifter, ventet" : "Utgifter", f ? f.expense : started ? t.expenseActual : t.expenseBudget,
      f ? `ført ${kr(t.expenseActual)}` : started ? `av ${kr(t.expenseBudget)} budsjett` : "budsjett"),
  );

  renderWelcome();
  renderGetRight();
  renderSoon();
  renderReview();
  renderPayday();
  renderSpending(acts);
  renderMissing(items, acts, started);
  renderCategoryBars(items, acts, started);
  renderOwe();
  renderPeopleSummary(budgetItems(), acts, started);
  renderPriceChanges(items);
  renderYear();
  renderTrends();
  renderSetAside();
  renderDuePlan(items, acts);
}

function renderMissing(items, acts, started) {
  const list = document.getElementById("missingList");
  const card = document.getElementById("missingCard");
  if (!items.length) {
    card.classList.remove("all-done");
    list.replaceChildren(el("p", { class: "muted", text: "Legg til poster under «Poster» for å komme i gang." }));
    return;
  }
  if (beforeStart(viewYm)) {
    card.classList.remove("all-done");
    list.replaceChildren(el("p", { class: "muted", text: `Du begynte i ${monthShort(startYm())}. Måneder før det telles ikke.` }));
    return;
  }
  if (!started) {
    card.classList.remove("all-done");
    list.replaceChildren(el("p", { class: "muted", text: "Måneden har ikke startet ennå." }));
    return;
  }
  // Variable items without an amount; weekly/biweekly ones per payment that has come
  const missing = [];
  for (const it of items) {
    if (it.type !== "variable") continue;
    if (it.interval_days && it.anchor_date) {
      // Newest first, so today's payment is the first field. Payments before
      // the chosen date are from before the item was tracked: not missing.
      const entered = acts.payments.get(it.id);
      for (const day of paymentDays(it, viewYm).reverse()) {
        if (payDate(viewYm, day) < it.anchor_date) continue;
        if (dayHasCome(viewYm, day) && !entered?.has(day)) missing.push({ it, day });
      }
    } else if (!acts.has(it.id)) {
      missing.push({ it, day: null });
    }
  }
  card.classList.toggle("all-done", missing.length === 0);
  if (!missing.length) {
    list.replaceChildren(el("p", { class: "done-msg", text: `Alt er ført for ${monthTitle(viewYm).toLowerCase()} \u{1F389}` }));
    return;
  }
  list.replaceChildren(...missing.map(({ it, day }, index) => {
    const key = day ? `${it.id}:${day}` : it.id;
    const input = el("input", {
      type: "text", inputmode: "numeric", class: "amount-input",
      placeholder: `≈ ${numberFormat.format(day ? amountAt(it, viewYm) : monthly(it, viewYm))}`,
      "data-focus-key": `missing:${key}`,
      "aria-label": `Beløp for ${it.name}${day ? ` ${day}.` : ""}`,
      onkeydown: (e) => {
        if (e.key === "Enter") {
          // The saved row disappears, so the next one takes its place
          focusNextMissing = index;
          e.target.blur();
        }
      },
      onchange: (e) => saveAmountFromInput(it, e.target, day),
    });
    const where = [it.category, it.subcategory].filter(Boolean).join(" › ");
    return el("div", { class: "missing-row", "data-nav": `missing:${key}`, "data-item": it.id },
      el("span", { class: "dot", style: `background:${categoryColor(it.category || NO_CATEGORY)}` }),
      el("div", { class: "row-text" },
        el("div", { class: "row-name", text: it.name }),
        el("div", { class: "row-meta", text: day ? `utbetaling ${payDayLabel(viewYm, day)}` : where })),
      personTag(it),
      input);
  }));
  if (focusNextMissing !== null) {
    const inputs = list.querySelectorAll("input");
    (inputs[focusNextMissing] || inputs[inputs.length - 1])?.focus();
    focusNextMissing = null;
  }
}

function renderCategoryBars(items, acts, started) {
  const box = document.getElementById("categoryBars");
  const expenses = items.filter((it) => it.kind === "expense");
  if (!expenses.length) {
    box.replaceChildren(el("p", { class: "muted", text: "Ingen utgifter ennå." }));
    return;
  }
  const value = (it) => (started ? actualOf(it, acts, viewYm) ?? monthly(it, viewYm) : monthly(it, viewYm));
  const groups = [...groupBy(expenses, (it) => it.category || NO_CATEGORY)]
    .map(([name, list]) => ({ name, list, sum: list.reduce((s, it) => s + value(it), 0) }))
    .sort((a, b) => b.sum - a.sum);
  const total = groups.reduce((s, g) => s + g.sum, 0) || 1;
  const max = groups[0].sum || 1;

  box.replaceChildren(...groups.map((g) => {
    const color = categoryColor(g.name);
    const open = expandedCategories.has(g.name);
    const head = el("button", {
      type: "button", class: "bar-row", "aria-expanded": String(open), "data-nav": `bar:${g.name}`,
      onclick: () => {
        if (open) expandedCategories.delete(g.name);
        else expandedCategories.add(g.name);
        render();
      },
    },
      el("div", { class: "bar-label" },
        el("span", { class: "bar-name", text: `${open ? "▾" : "▸"} ${g.name}` }),
        el("span", { class: "bar-amount", text: `${kr(g.sum)} · ${Math.round((g.sum / total) * 100)} %` })),
      el("div", { class: "bar-track" },
        el("div", { class: "bar-fill", style: `width:${(g.sum / max) * 100}%;background:${color}` })));
    if (!open) return el("div", { class: "bar-group" }, head);
    const subs = [...groupBy(g.list, (it) => it.subcategory || "Annet")].map(([sub, list]) =>
      el("div", { class: "bar-sub" },
        el("div", { class: "bar-sub-head" },
          el("span", { text: sub }),
          el("span", { text: kr(list.reduce((s, it) => s + value(it), 0)) })),
        ...list.map((it) => el("div", { class: "bar-item" },
          el("span", { text: it.name }), el("span", { text: kr(value(it)) })))));
    return el("div", { class: "bar-group open", style: `--cat:${color}` }, head, ...subs);
  }));
}

// ---- Unusual amounts ----
// A bill far above its usual amount is worth a look: a wrong invoice, a
// price hike or a double charge.

// The usual amount per item: the median of the last three months entered
// before `ym`, else the budget
function usualAmounts(ym) {
  const prev = [1, 2, 3].map((n) => Store.actualsFor(shiftYm(ym, -n)));
  return (it) => {
    const vals = prev.map((a) => a.get(it.id)).filter((v) => v !== undefined && v !== null && v > 0).sort((a, b) => a - b);
    return vals.length ? vals[Math.floor(vals.length / 2)] : monthly(it, ym);
  };
}

function isUnusual(it, amount, usual) {
  if (it.kind !== "expense" || itemMode(it) !== "bill" || it.interval_days || !(usual > 0)) return false;
  return amount >= usual * 1.5 && amount - usual >= 300;
}

function unusualBadge(it, amount, usual) {
  if (typeof featureOn === "function" && !featureOn("unusual")) return null;
  if (amount === undefined || amount === null || !isUnusual(it, amount, usual)) return null;
  return el("div", { class: "price-badge bad unusual-badge", text: `Uvanlig høyt – vanligvis ca. ${kr(usual)}` });
}

// ---- Month ----

// Where a month's amount comes from (amounts.js), shown on the row
const AMOUNT_SOURCES = { invoices: "fra fakturaer", bank: "fra banken" };

// Save a month's amount, or one payment's when `day` is given
function saveAmountFromInput(item, input, day = null) {
  const amount = parseAmount(input.value);
  if (Number.isNaN(amount)) {
    input.classList.add("invalid");
    return;
  }
  if (day) Store.setPayment(item.id, payDate(viewYm, day), amount);
  else Store.setActual(item.id, viewYm, amount);
  rerenderKeepingFocus();
}

// Re-render after the focus has moved, then put it back on the same field
function rerenderKeepingFocus() {
  setTimeout(() => {
    const key = document.activeElement?.dataset?.focusKey;
    render();
    if (key) document.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
  }, 0);
}

function renderMonth() {
  const box = document.getElementById("monthList");
  const items = monthItems(viewYm);
  if (!items.length) {
    box.replaceChildren(el("div", { class: "card muted", text: "Ingen poster ennå. Legg dem til under «Poster»." }));
    return;
  }
  const acts = Store.actualsFor(viewYm);
  const started = monthStarted(viewYm);
  const usual = usualAmounts(viewYm);

  const row = (it) => {
    if (it.synthetic) {
      return el("div", { class: `month-row ${itemClass(it)}`, "data-nav": `month:${it.id}` },
        el("div", { class: "row-text" },
          el("div", { class: "row-name", text: it.name }),
          el("div", { class: "row-meta", text: "detaljene er private" })),
        el("div", { class: "row-amount", text: kr(actualOf(it, acts, viewYm)) }));
    }
    if (it.interval_days && it.anchor_date) return paymentRow(it);
    if (acts.purchases.has(it.id)) return purchasesRow(it);
    const has = acts.has(it.id);
    const missing = started && it.type === "variable" && !has;
    return el("div", {
      class: `month-row ${itemClass(it)}${missing ? " is-missing" : ""}`,
      "data-nav": `month:${it.id}`, "data-item": it.id,
    },
      el("div", { class: "row-text" },
        el("div", { class: "row-name", text: it.name }),
        el("div", { class: "row-meta", text: [`budsjett ${it.unsure || it.currency ? "≈ " : ""}${kr(monthly(it, viewYm))}`, it.currency ? fxText(it.currency, amountAtFx(it, viewYm)) : "", it.type === "variable" ? "varierer" : "", paydaysLabel(it, viewYm) || dueLabel(it), AMOUNT_SOURCES[acts.source.get(it.id)] || "",
          carriedInto(viewYm, it.id) ? `inkl. ${kr(carriedInto(viewYm, it.id))} fra ${MONTH_NAMES[Number(shiftYm(viewYm, -1).slice(5)) - 1]}` : ""].filter(Boolean).join(" · ") }),
        has ? unusualBadge(it, acts.get(it.id), usual(it)) : null,
        acts.source.get(it.id) === "manual" && acts.computed.has(it.id) && acts.computed.get(it.id) !== acts.get(it.id)
          ? el("button", { type: "button", class: "link-btn small", text: `Overstyrt · bruk beregnet (${kr(acts.computed.get(it.id))})`,
            title: "Fjern beløpet du skrev inn, og bruk det fakturaene eller banken gir",
            onclick: () => { Store.setActual(it.id, viewYm, null); render(); showToast("Bruker beregnet beløp", () => { undoSteps(1); render(); }); } })
          : null),
      privateTag(it),
      personTag(it),
      el("input", {
        type: "text", inputmode: "numeric", class: "amount-input",
        value: has && acts.get(it.id) !== null ? String(acts.get(it.id)) : "",
        placeholder: it.type === "fixed" ? numberFormat.format(monthly(it, viewYm)) : "—",
        "data-focus-key": `month:${it.id}`,
        "aria-label": `Beløp for ${it.name}`,
        onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
        onchange: (e) => saveAmountFromInput(it, e.target),
      }),
      moreButton(it));
  };

  // Items with purchases: the sum is the amount; the purchases unfold below
  const purchasesRow = (it) => {
    const info = acts.purchases.get(it.id);
    const budget = monthly(it, viewYm);
    return el("div", { class: `month-row purchases-month-row ${itemClass(it)}`, "data-nav": `month:${it.id}`, "data-item": it.id },
      el("div", { class: "row-text" },
        el("div", { class: "row-name", text: it.name }),
        el("div", { class: "row-meta", text: `brukt ${kr(info.sum)} av ${kr(budget)} · ${budget - info.sum >= 0 ? `igjen ${kr(budget - info.sum)}` : `${kr(info.sum - budget)} over`}` })),
      privateTag(it),
      personTag(it),
      el("div", { class: "row-amount", title: "Summen av kjøpene", text: kr(info.sum) }),
      moreButton(it),
      purchaseRowExtras(it, acts));
  };

  // Weekly/biweekly: one small field per payment day
  const paymentRow = (it) => {
    const entered = acts.payments.get(it.id);
    const days = paymentDays(it, viewYm);
    const anyMissing = it.type === "variable" && days.some((d) => dayHasCome(viewYm, d) && !entered?.has(d));
    return el("div", {
      class: `month-row payments-row ${itemClass(it)}${anyMissing ? " is-missing" : ""}`,
      "data-nav": `month:${it.id}`, "data-item": it.id,
    },
      el("div", { class: "row-text" },
        el("div", { class: "row-name", text: it.name }),
        el("div", { class: "row-meta", text: `${kr(actualOf(it, acts, viewYm) ?? 0)} hittil · anslag ${kr(amountAt(it, viewYm))} per utbetaling` })),
      privateTag(it),
      personTag(it),
      el("div", { class: "pay-fields" }, ...days.map((day) => {
        const has = entered?.has(day);
        const due = dayHasCome(viewYm, day);
        const isToday = payDate(viewYm, day) === isoDate(new Date());
        return el("label", { class: `pay-field${it.type === "variable" && due && !has ? " missing" : ""}${due ? "" : " future"}${isToday ? " today" : ""}` },
          el("span", { text: isToday ? `i dag ${day}.` : `${weekdayOf(viewYm, day).slice(0, 3)} ${day}.` }),
          el("input", {
            type: "text", inputmode: "numeric", class: "amount-input",
            value: has && entered.get(day) !== null ? String(entered.get(day)) : "",
            placeholder: numberFormat.format(amountAt(it, viewYm)),
            "data-focus-key": `pay:${it.id}:${day}`,
            "aria-label": `${it.name} ${day}.`,
            onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
            onchange: (e) => saveAmountFromInput(it, e.target, day),
          }));
      }), moreButton(it)));
  };

  // Folded apart from Poster: "month:expense:Mat"
  const section = (kind, title, list, color) => {
    const actual = list.reduce((s, it) => s + (actualOf(it, acts, viewYm) ?? 0), 0);
    const budget = list.reduce((s, it) => s + monthly(it, viewYm), 0);
    const key = `month:${kind}:${title}`;
    const collapsed = collapsedGroups.has(key);
    const subs = collapsed ? [] : [...groupBy(list, (it) => it.subcategory)];
    return el("div", { class: `card group-card${collapsed ? " collapsed" : ""}`, style: `--cat:${color}` },
      el("div", { class: "group-head" },
        groupToggle(key, title, `${kr(actual)} / ${kr(budget)}`, list.length)),
      ...subs.map(([sub, rows]) => [
        sub ? el("div", { class: "sub-head", text: sub }) : null,
        ...rows.map(row),
      ]));
  };

  const incomes = items.filter((it) => it.kind === "income");
  const expenses = items.filter((it) => it.kind === "expense");
  const parts = [];
  const keys = [...new Set(items.map((it) => `month:${it.kind}:${it.category || NO_CATEGORY}`))];
  if (keys.length > 1) {
    const all = keys.every((k) => collapsedGroups.has(k));
    parts.push(el("div", { class: "month-tools" },
      el("button", { type: "button", class: "btn-ghost small-btn", "data-nav": "month-fold-all", text: all ? "Vis alle" : "Skjul alle",
        onclick: () => setCollapsed(keys, !all) })));
  }
  if (incomes.length) {
    parts.push(el("h2", { class: "section-title income", text: "Inntekter" }));
    for (const [cat, list] of groupBy(incomes, (it) => it.category || NO_CATEGORY)) {
      parts.push(section("income", cat, list, "var(--teal)"));
    }
  }
  if (expenses.length) {
    parts.push(el("h2", { class: "section-title", text: "Utgifter" }));
    for (const [cat, list] of groupBy(expenses, (it) => it.category || NO_CATEGORY)) {
      parts.push(section("expense", cat, list, categoryColor(cat)));
    }
  }
  box.replaceChildren(...parts);
}

// ---- Items ----

// Categories folded together, per device: "expense:Abonnement" in Poster,
// "month:expense:Abonnement" in Måned
const COLLAPSED_KEY = "draupnir-collapsed";
const collapsedGroups = new Set((() => {
  try { return JSON.parse(localStorage.getItem(COLLAPSED_KEY)) || []; } catch { return []; }
})());
function setCollapsed(keys, collapsed) {
  for (const k of keys) collapsed ? collapsedGroups.add(k) : collapsedGroups.delete(k);
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsedGroups])); } catch { /* not kept */ }
  if (keys.some((k) => k.startsWith("month:"))) renderMonth();
  else renderItems();
}

// The category name and sum: a button that folds the card
function groupToggle(key, title, sum, count) {
  const collapsed = collapsedGroups.has(key);
  return el("button", {
    type: "button", class: "group-toggle", "aria-expanded": String(!collapsed), "data-nav": `group:${key}`,
    onclick: () => setCollapsed([key], !collapsed),
  },
  el("span", { class: "chevron", "aria-hidden": "true" }),
  el("h3", { text: title }),
  el("span", { class: "group-sum", text: collapsed ? `${count} ${count === 1 ? "post" : "poster"} · ${sum}` : sum }));
}

let foldAllKeys = [];

// «Oppsett»: people, accounts and cards, undo history and the rest
function renderSettings() {
  renderPeopleSettings();
  renderAccountSettings();
  renderFeatureSettings();
  renderFxSettings();
  renderBank();
  renderStartSetting();
  if (typeof renderCleanup === "function") renderCleanup();
  renderHistory();
}

// «Alle utgifter, enkelt»: every expense on one list, biggest first, with
// what it costs a month and a year. Stored per device.
const ITEMS_VIEW_KEY = "draupnir-items-view";
let itemsView = (() => { try { return localStorage.getItem(ITEMS_VIEW_KEY) || "groups"; } catch { return "groups"; } })();

function initItemsView() {
  const seg = document.getElementById("itemsViewSeg");
  setSeg("itemsViewSeg", itemsView);
  seg.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    itemsView = b.dataset.value;
    try { localStorage.setItem(ITEMS_VIEW_KEY, itemsView); } catch { /* per device only */ }
    setSeg("itemsViewSeg", itemsView);
    renderItems();
  });
}

// Poster: «Enkel» is biggest first unless Navn is chosen; «Etter kategori»
// sorts the items within each (sub)category by name unless Beløp is chosen
const SIMPLE_SORTERS = [["amount", "Beløp", (a, b) => b.m - a.m], ["name", "Navn", (a, b) => byName(a.it, b.it)]];
const ITEM_SORTERS = [["name", "Navn", byName], ["amount", "Beløp", byAmountDesc((it) => averageMonthly(it))]];

function simpleExpenses(items) {
  const all = items.filter((it) => it.kind === "expense");
  const once = all.filter((it) => it.once_date);
  const rows = sortedBy("items-simple", all.filter((it) => !it.once_date).map((it) => ({ it, m: averageMonthly(it) }))
    .filter((r) => r.m > 0), SIMPLE_SORTERS);
  const total = rows.reduce((s, r) => s + r.m, 0);
  if (!rows.length) return [el("div", { class: "card muted", text: "Ingen utgifter ennå." })];
  const fixed = rows.filter((r) => r.it.type === "fixed").reduce((s, r) => s + r.m, 0);
  const max = Math.max(...rows.map((r) => r.m));
  return [
    el("div", { class: "card simple-total" },
      el("div", { class: "stat-label", text: "Utgifter" }),
      el("div", { class: "simple-big", text: `${kr(total)} i måneden` }),
      el("div", { class: "muted small", text: `${kr(total * 12)} i året · ${rows.length} utgifter · faste ${kr(fixed)}, varierende ${kr(total - fixed)}` })),
    el("div", { class: "card simple-list" },
      rows.length > 1 ? sortToggle("items-simple", SIMPLE_SORTERS) : null,
      ...rows.map(({ it, m }) => {
        const cat = it.category || NO_CATEGORY;
        const freq = it.frequency > 1 ? ` · ${kr(amountAt(it, todayYm()))} ${freqLabel(it)}` : "";
        return el(it.synthetic ? "div" : "button", {
          type: it.synthetic ? null : "button", class: "simple-row", "data-nav": `simple:${it.id}`, "data-item": it.synthetic ? null : it.id,
          onclick: it.synthetic ? null : () => openItemDialog(it),
        },
        el("span", { class: "simple-name", text: it.name }),
        el("span", { class: "simple-amt", text: `${it.interval_days || it.unsure ? "≈ " : ""}${kr(m)}` }),
        el("span", { class: "simple-bar" }, el("span", { style: `width:${Math.max(2, (m / max) * 100)}%;background:${categoryColor(cat)}` })),
        el("span", { class: "simple-meta", text: `${cat} · ${Math.round((m / total) * 100)} %${freq}${it.unsure ? " · usikkert beløp" : ""}` }));
      }),
      el("p", { class: "muted small simple-foot", text: `Beløpene er per måned i snitt${once.length ? ` · ${once.length} ${once.length === 1 ? "engangsutgift vises" : "engangsutgifter vises"} under «Etter kategori»` : ""}.` })),
  ];
}

function renderItems() {
  document.getElementById("emptyState").hidden = Store.items().length > 0;
  const all = filteredItems();
  if (itemsView === "simple") {
    document.getElementById("foldAllBtn").hidden = true;
    foldAllKeys = [];
    document.getElementById("itemList").replaceChildren(...(Store.items().length ? simpleExpenses(all.filter((it) => !isArchived(it))) : []));
    return;
  }
  const archived = all.filter(isArchived);
  const items = all.filter((it) => !isArchived(it));
  const box = document.getElementById("itemList");
  const parts = [];
  // «Skjul alle» / «Vis alle» covers every category on the page
  const allKeys = [...items.map((it) => `${it.kind}:${it.category || NO_CATEGORY}`), ...(archived.length ? ["archive"] : [])];
  foldAllKeys = [...new Set(allKeys)];
  const foldBtn = document.getElementById("foldAllBtn");
  foldBtn.hidden = foldAllKeys.length < 2;
  foldBtn.textContent = foldAllKeys.every((k) => collapsedGroups.has(k)) ? "Vis alle" : "Skjul alle";
  for (const [kind, title] of [["income", "Inntekter"], ["expense", "Utgifter"]]) {
    const list = items.filter((it) => it.kind === kind);
    if (!list.length) continue;
    parts.push(el("h2", { class: `section-title${kind === "income" ? " income" : ""}`, text: title }));
    for (const [cat, catItems] of groupBy(list, (it) => it.category || NO_CATEGORY)) {
      const color = kind === "income" ? "var(--teal)" : categoryColor(cat);
      const budget = catItems.reduce((s, it) => s + averageMonthly(it), 0);
      const key = `${kind}:${cat}`;
      const collapsed = collapsedGroups.has(key);
      parts.push(el("div", { class: `card group-card${collapsed ? " collapsed" : ""}`, style: `--cat:${color}` },
        el("div", { class: "group-head" },
          groupToggle(key, cat, `${kr(budget)}/mnd`, catItems.length),
          catItems.every((it) => it.synthetic) ? null : el("button", {
            type: "button", class: "add-in-group", "aria-label": `Ny post i ${cat}`, text: "+",
            onclick: () => openItemDialog(null, { kind, category: cat === NO_CATEGORY ? "" : cat, person_id: defaultPerson() }),
          })),
        ...(collapsed ? [] : [...groupBy(catItems, (it) => it.subcategory)]).map(([sub, rows]) => [
          sub ? el("div", { class: "sub-head", text: sub }) : null,
          ...sortedBy("items", rows, ITEM_SORTERS).map(itemRow),
        ])));
    }
  }
  if (items.length > 1) parts.unshift(sortToggle("items", ITEM_SORTERS));
  if (archived.length) {
    parts.push(el("h2", { class: "section-title muted-title", text: "Tidligere" }));
    const collapsed = collapsedGroups.has("archive");
    parts.push(el("div", { class: `card group-card archive-card${collapsed ? " collapsed" : ""}`, style: "--cat:var(--text-dim)" },
      el("div", { class: "group-head" },
        groupToggle("archive", "Sagt opp og tidligere engangsposter", `${archived.length}`, archived.length)),
      ...(collapsed ? [] : archived.map(itemRow))));
  }
  box.replaceChildren(...parts);
}

// One-offs more than two months back and cancelled items clutter the list;
// they go to «Tidligere»
function isArchived(it) {
  if (it.end_ym && it.end_ym < todayYm()) return true;
  return !!it.once_date && it.once_date.slice(0, 7) < shiftYm(todayYm(), -2);
}

function itemRow(it) {
  const amountText = it.once_date
    ? kr(amountAt(it, it.once_date.slice(0, 7)))
    : `${it.interval_days || it.unsure ? "≈ " : ""}${kr(averageMonthly(it))}/mnd`;
  const meta = it.synthetic
    ? `${it.members.length} private poster`
    : [`${it.type === "fixed" ? "Fast" : "Varierer"} · ${kr(amountAt(it, todayYm()))} ${it.interval_days ? "per utbetaling" : freqLabel(it)}`,
      it.currency ? fxItemNote(it, amountAtFx(it, todayYm())) : "", dueLabel(it), payLabel(it), endedLabel(it), it.unsure ? "usikkert beløp" : ""].filter(Boolean).join(" · ");
  return el("div", {
    class: `item-row ${itemClass(it)}`, "data-nav": `item:${it.id}`, "data-item": it.synthetic ? null : it.id,
  }, el(it.synthetic ? "div" : "button", {
    type: it.synthetic ? null : "button", class: "item-main",
    onclick: it.synthetic ? null : () => openItemDialog(it),
  },
    el("div", { class: "row-text" },
      el("div", { class: "row-name", text: it.name }),
      el("div", { class: "row-meta", text: meta }),
      it.note && !it.synthetic ? el("div", { class: "row-note", text: it.note }) : null,
      // Under the text, so it never squeezes the name on a phone
      priceBadge(it)),
    privateTag(it),
    personTag(it),
    el("div", { class: "row-amount", text: amountText })),
  it.synthetic ? null : moreButton(it));
}

// ---- Item dialog ----

const dialog = document.getElementById("itemDialog");
let editingId = null;
let dialogPerson = null;
let reviewTouched = false;

function defaultPerson() {
  return personFilter === "all" || personFilter === "shared" ? null : personFilter;
}

function renderPersonChips() {
  const people = Store.people();
  document.getElementById("personField").hidden = people.length === 0;
  const chip = (id, name) => el("button", {
    type: "button",
    class: `chip${(dialogPerson || null) === id ? " active" : ""}`,
    style: `--person:${personColor(id)}`,
    onclick: () => { dialogPerson = id; renderPersonChips(); },
  }, name);
  document.getElementById("personChips").replaceChildren(
    ...people.map((p) => chip(p.id, p.name)), chip(null, "Felles"));
  // Only an item that belongs to someone can be private
  document.getElementById("privateField").hidden = !dialogPerson;
  document.getElementById("privateLabel").textContent = dialogPerson
    ? `Privat – bare ${personName(dialogPerson)} ser detaljene` : "";
}

function segValue(id) {
  return document.querySelector(`#${id} .active`).dataset.value;
}
function setSeg(id, value) {
  for (const b of document.querySelectorAll(`#${id} button`)) {
    b.classList.toggle("active", b.dataset.value === value);
  }
}

function fillOptions(listId, values) {
  document.getElementById(listId).replaceChildren(...values.map((v) => el("option", { value: v })));
}

function updateDialogHints() {
  const kind = segValue("kindSeg");
  // Spending: a monthly budget filled by purchases; no amount type, frequency or due date
  const spending = kind === "expense" && segValue("modeSeg") === "spending";
  const type = spending ? "variable" : segValue("typeSeg");
  document.getElementById("modeField").hidden = kind !== "expense";
  document.getElementById("modeHint").textContent = kind !== "expense" ? ""
    : spending ? "Budsjett for mat, husholdning og lignende. Fylles av kjøp og kvitteringer, og står i kjøpsarket."
      : "Ett beløp i måneden, fast eller varierende. En kvittering for den fører beløpet.";
  document.getElementById("typeSeg").hidden = spending;
  document.getElementById("frequencyField").hidden = spending;
  if (spending) document.getElementById("fFrequency").value = "1";
  fillOptions("categoryOptions", Store.categories(kind));
  fillOptions("subcategoryOptions", Store.subcategories(document.getElementById("fCategory").value.trim()));
  const changes = editingId ? Store.priceChangesFor(editingId) : [];
  document.getElementById("fAmountLabel").textContent = changes.length
    ? (kind === "income" ? "Startbeløp" : "Startpris") : spending ? "Budsjett per måned" : type === "variable" ? "Anslått beløp" : "Beløp";
  const currency = document.getElementById("fCurrency").value;
  const fx = currency && currency !== "NOK" ? currency : null;
  document.getElementById("fAmount").inputMode = fx ? "decimal" : "numeric";
  const typed = parseAmount(document.getElementById("fAmount").value, !!fx);
  // Hints below are in kroner
  const amount = fx && typed ? toNok(fx, typed) : typed;
  const { frequency: freq, interval_days: interval } = readFrequency();
  const anchor = document.getElementById("fAnchor").value;
  const hints = [];
  if (fx && typed) {
    const info = fxRateInfo(fx);
    hints.push(`≈ ${kr(amount)} med ${info ? `dagens kurs (${fxNumber.format(info.rate)})` : "en anslått kurs"} + ${String(fxMarkup()).replace(".", ",")} % påslag`);
  }
  const once = readFrequency().once;
  if (amount && once) {
    const date = document.getElementById("fAnchor").value;
    if (date) hints.push(`Bare i ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`);
  } else if (amount && interval) {
    hints.push(`≈ ${kr(Math.round((amount * 365.25) / interval / 12))} per måned i snitt`);
    if (anchor) {
      const ym = todayYm();
      const n = paymentDays({ interval_days: interval, anchor_date: anchor }, ym).length;
      hints.push(`${n} utbetalinger i ${MONTH_NAMES[Number(ym.slice(5)) - 1]}`);
    }
  } else if (amount && freq > 1) hints.push(`≈ ${kr(Math.round(amount / freq))} per måned`);
  if (changes.length) {
    const item = Store.item(editingId);
    hints.push(`${kind === "income" ? "Beløp" : "Pris"} nå: ${kr(amountAt(item, todayYm()))}`);
    const next = nextPriceChange(item);
    if (next) hints.push(`${money(item, next.amount)} fra ${monthShort(next.from_ym)}`);
  }
  document.getElementById("perMonthHint").textContent = hints.join(" · ");
  document.getElementById("dueRow").hidden = !!interval || once || spending;
  document.getElementById("anchorField").hidden = !interval && !once;
  document.getElementById("anchorLabel").textContent = once
    ? (kind === "income" ? "Utbetales" : "Trekkes")
    : "Første utbetaling du vil føre";
  document.getElementById("fAmountLabel").textContent += interval ? " per utbetaling" : "";
  document.getElementById("dueMonthField").hidden = freq === 1;
  const income = kind === "income";
  document.getElementById("reviewField").hidden = income;
  updatePayFields();
  document.getElementById("dueDayLabel").textContent = income ? "Utbetales" : "Trekkes";
  document.getElementById("dueMonthLabel").textContent = freq === 3
    ? (income ? "Første utbetaling i" : "Første trekk i")
    : (income ? "Utbetales i" : "Trekkes i");
  if (editingId) renderPriceEditor(); // headings follow income/expense
  dialog.dataset.kind = kind;
  dialog.dataset.type = type;
}

// The frequency select holds months ("1", "3", "12"), days ("d7", "d14")
// or "once" for a one-off on the date in fAnchor
function readFrequency() {
  const v = document.getElementById("fFrequency").value;
  if (v === "once") return { frequency: 1, interval_days: null, once: true };
  return v.startsWith("d")
    ? { frequency: 1, interval_days: Number(v.slice(1)), once: false }
    : { frequency: Number(v), interval_days: null, once: false };
}

function openItemDialog(item, defaults = {}) {
  editingId = item?.id || null;
  const v = item || { kind: "expense", type: "fixed", frequency: 1, person_id: defaultPerson(), ...defaults };
  dialogPerson = v.person_id || null;
  renderPersonChips();
  document.getElementById("itemDialogTitle").textContent = item ? "Rediger post" : "Ny post";
  setSeg("kindSeg", v.kind);
  setSeg("typeSeg", v.type);
  document.getElementById("fName").value = v.name || "";
  document.getElementById("fCategory").value = v.category || "";
  document.getElementById("fSubcategory").value = v.subcategory || "";
  document.getElementById("fNote").value = v.note || "";
  document.getElementById("fAmount").value = item ? String(item.amount).replace(".", ",") : "";
  document.getElementById("fCurrency").value = v.currency || "NOK";
  document.getElementById("currencyField").hidden = !featureOn("fx") && !v.currency;
  document.getElementById("fFrequency").value = v.once_date ? "once"
    : v.interval_days ? `d${v.interval_days}` : String(v.frequency || 1);
  document.getElementById("fAnchor").value = v.anchor_date || v.once_date || "";
  document.getElementById("fPrivate").checked = !!v.private;
  fillPayFrom(v.kind || "expense", v);
  fillEarmark(item);
  setSeg("modeSeg", (v.kind || "expense") === "expense" ? (item ? itemMode(item) : v.mode || "bill") : "bill");
  setSeg("paySeg", v.pay_method === "kort" ? "" : v.pay_method || "");
  fillBankOptions();
  document.getElementById("fReview").checked = item ? !!item.review : isSubscriptionCategory(v.category);
  document.getElementById("fUnsure").checked = !!v.unsure;
  reviewTouched = false;
  document.getElementById("endedNote").hidden = !item?.end_ym;
  document.getElementById("endedText").textContent = item?.end_ym ? `Sagt opp: ${endedLabel(item)}.` : "";
  document.getElementById("fDueDay").value = v.due_day ? String(v.due_day) : "";
  document.getElementById("fDueMonth").value = String(v.due_month || new Date().getMonth() + 1);
  document.getElementById("deleteItemBtn").hidden = !item;
  resetPriceForm();
  document.getElementById("priceSection").open = false; // folded until needed
  renderPriceEditor();
  if (typeof renderItemInvoices === "function") renderItemInvoices(editingId);
  updateDialogHints();
  dialog.showModal();
  if (!item) document.getElementById("fName").focus();
}

function initDialog() {
  document.getElementById("fDueDay").replaceChildren(
    el("option", { value: "", text: "Ikke satt" }),
    ...Array.from({ length: 30 }, (_, i) => el("option", { value: String(i + 1), text: `${i + 1}.` })),
    el("option", { value: "31", text: "Siste dag i måneden" }));
  document.getElementById("fDueMonth").replaceChildren(
    ...MONTH_NAMES.map((m, i) => el("option", { value: String(i + 1), text: m })));
  for (const seg of ["kindSeg", "typeSeg", "modeSeg"]) {
    document.getElementById(seg).addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const was = segValue(seg);
      setSeg(seg, b.dataset.value);
      // Income has no cards: rebuild «Betales fra» / «Kommer inn på», keeping an account
      if (seg === "kindSeg" && was !== b.dataset.value) {
        const from = document.getElementById("fPayFrom").value;
        fillPayFrom(b.dataset.value, { account_id: from.startsWith("acc:") ? from.slice(4) : null });
      }
      updateDialogHints();
    });
  }
  // Tapping the chosen payment method again clears it
  document.getElementById("paySeg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    setSeg("paySeg", b.classList.contains("active") ? "" : b.dataset.value);
    updatePayFields();
  });
  document.getElementById("fPayFrom").addEventListener("change", (e) => {
    updatePayFields();
    if (e.target.value === "new") document.getElementById("fNewCardName").focus();
  });
  for (const id of ["fCategory", "fAmount", "fFrequency", "fAnchor", "fCurrency"]) {
    document.getElementById(id).addEventListener("input", updateDialogHints);
  }
  // New subscriptions are reviewed by default, unless the box was changed by hand
  document.getElementById("fReview").addEventListener("change", () => { reviewTouched = true; });
  document.getElementById("fCategory").addEventListener("input", (e) => {
    if (!editingId && !reviewTouched) document.getElementById("fReview").checked = isSubscriptionCategory(e.target.value);
  });
  document.getElementById("resumeBtn").addEventListener("click", () => {
    const it = Store.item(editingId);
    dialog.close();
    if (it) resumeItem(it);
  });
  document.getElementById("cancelItemBtn").addEventListener("click", () => dialog.close());
  document.getElementById("itemForm").addEventListener("submit", (e) => {
    const name = document.getElementById("fName").value.trim();
    const currency = document.getElementById("fCurrency").value;
    const amount = parseAmount(document.getElementById("fAmount").value, currency !== "NOK");
    if (!name || Number.isNaN(amount)) {
      e.preventDefault();
      alert(name ? "Beløpet må være et tall." : "Posten må ha et navn.");
      return;
    }
    const freq = readFrequency();
    const date = document.getElementById("fAnchor").value || null;
    if ((freq.interval_days || freq.once) && !date) {
      e.preventDefault();
      alert(freq.once ? "Velg datoen." : "Velg én dato du fikk eller får utbetalingen, så regner appen ut resten.");
      return;
    }
    const existing = editingId ? Store.item(editingId) : null;
    const kind = segValue("kindSeg");
    const from = document.getElementById("fPayFrom").value;
    let pay = kind === "expense" ? payValue() : null;
    let accountId = from.startsWith("acc:") ? from.slice(4) || null : null;
    let cardId = null;
    let card = null; // a card to create along with the item
    if (kind === "expense" && from.startsWith("card:")) {
      const c = Store.cards().find((x) => `card:${x.id}` === from);
      cardId = c?.id || null;
      accountId = c?.account_id || null;
      pay = "kort";
    } else if (kind === "expense" && from === "new") {
      const cardName = document.getElementById("fNewCardName").value.trim();
      const last4 = document.getElementById("fNewCardLast4").value.replace(/\D/g, "");
      if (!cardName || (last4 && last4.length !== 4)) {
        e.preventDefault();
        document.getElementById(cardName ? "fNewCardLast4" : "fNewCardName").focus();
        return;
      }
      card = { id: crypto.randomUUID(), name: cardName, bank: document.getElementById("fNewCardBank").value, last4: last4 || null,
        account_id: document.getElementById("fNewCardAccount").value || null, sort: Store.cards().length, isNew: true };
      cardId = card.id;
      accountId = card.account_id;
      pay = "kort";
    }
    const save = () => Store.saveItem({
      id: editingId,
      kind: segValue("kindSeg"),
      name,
      category: document.getElementById("fCategory").value,
      subcategory: document.getElementById("fSubcategory").value,
      note: document.getElementById("fNote").value,
      type: kind === "expense" && segValue("modeSeg") === "spending" ? "variable" : segValue("typeSeg"),
      mode: kind === "expense" ? segValue("modeSeg") : null,
      frequency: freq.frequency,
      interval_days: freq.interval_days,
      anchor_date: freq.interval_days ? date : null,
      once_date: freq.once ? date : null,
      amount: amount ?? 0,
      sort: existing?.sort || 0,
      person_id: dialogPerson,
      private: document.getElementById("fPrivate").checked,
      account_id: accountId,
      pay_method: pay,
      card_id: cardId,
      review: document.getElementById("fReview").checked,
      unsure: document.getElementById("fUnsure").checked,
      currency: currency === "NOK" ? null : currency,
      due_day: kind === "expense" && segValue("modeSeg") === "spending" ? null : Number(document.getElementById("fDueDay").value) || null,
      due_month: Number(document.getElementById("fDueMonth").value) || null,
    });
    // An income's earmark goes with it in the same undo step
    const earmark = kind === "income" ? document.getElementById("fEarmark")?.value || "" : "";
    Store.batch(`${editingId ? "Endret" : "Ny post"} «${name}»`, () => {
      if (card) Store.saveCard(card);
      const id = save();
      if (id && (earmark || earmarks()[id])) setEarmark(id, earmark || null);
    });
    render();
  });
  document.getElementById("deleteItemBtn").addEventListener("click", () => {
    const item = Store.item(editingId);
    dialog.close();
    if (item) deleteItem(item);
  });
}

// ---- Delete, undo and the ⋯ menu ----

function deleteItem(item) {
  Store.setDeleted(item.id, true);
  render();
  showToast(`Slettet «${item.name}»`, () => undoSteps(1));
}

// Undo the newest `count` changes from the history
function undoSteps(count) {
  const entries = Store.undo(count);
  if (!entries.length) {
    showToast("Ingenting å angre");
    return;
  }
  render();
  const more = entries.length > 1 ? ` og ${entries.length - 1} til` : "";
  showToast(`Angret: ${entries[0].label}${more}`);
}

function moreButton(item) {
  return el("button", {
    type: "button", class: "more-btn", "aria-label": `Valg for ${item.name}`, "aria-haspopup": "menu", text: "⋯",
    onclick: (e) => {
      e.stopPropagation();
      openRowMenu(e.currentTarget, item);
    },
  });
}

const rowMenu = document.getElementById("rowMenu");
let rowMenuOpener = null;

function openRowMenu(button, item) {
  if (!rowMenu.hidden && rowMenuOpener === button) return closeRowMenu();
  rowMenuOpener = button;
  // replaceChildren writes null as the text "null": leave the missing ones out
  rowMenu.replaceChildren(...[
    el("button", { type: "button", role: "menuitem", text: "Rediger",
      onclick: () => { closeRowMenu(); openItemDialog(Store.item(item.id)); } }),
    purchaseItems().some((it) => it.id === item.id) ? el("button", { type: "button", role: "menuitem", text: "Nytt kjøp",
      onclick: () => { closeRowMenu(); openPurchaseDialog(null, { itemId: item.id }); } }) : null,
    item.kind === "expense" && !item.once_date ? el("button", { type: "button", role: "menuitem",
      text: item.end_ym ? "Gjenoppta" : "Si opp",
      onclick: () => {
        closeRowMenu();
        if (item.end_ym) resumeItem(item);
        else cancelItem(item, lastPaidMonth(item));
      } }) : null,
    typeof openMergeDialog === "function" && !item.synthetic ? el("button", { type: "button", role: "menuitem", text: "Slå sammen med …",
      onclick: () => { closeRowMenu(); openMergeDialog(Store.item(item.id)); } }) : null,
    el("button", { type: "button", role: "menuitem", class: "danger", text: "Slett",
      onclick: () => { closeRowMenu(); deleteItem(item); } }),
  ].filter(Boolean));
  rowMenu.hidden = false;
  const r = button.getBoundingClientRect();
  const w = rowMenu.offsetWidth;
  const h = rowMenu.offsetHeight;
  rowMenu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
  rowMenu.style.top = `${r.bottom + 4 + h > innerHeight ? r.top - h - 4 : r.bottom + 4}px`;
  rowMenu.querySelector("button").focus();
}
function closeRowMenu() {
  if (rowMenu.hidden) return;
  rowMenu.hidden = true;
  rowMenuOpener?.focus({ preventScroll: true });
  rowMenuOpener = null;
}
document.addEventListener("click", (e) => { if (!rowMenu.contains(e.target)) closeRowMenu(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !rowMenu.hidden) {
    e.stopPropagation();
    closeRowMenu();
  }
}, true);
window.addEventListener("scroll", closeRowMenu, { passive: true });

// Ctrl-Z / Cmd-Z undoes the last change (not while typing in a field)
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z"
    && !e.target.matches?.("input, select, textarea") && !document.querySelector("dialog[open]")) {
    e.preventDefault();
    undoSteps(1);
  }
});

function renderHistory() {
  const box = document.getElementById("historyList");
  const entries = Store.history;
  if (!entries.length) {
    box.replaceChildren(el("p", { class: "muted small", text: "Ingen endringer å angre ennå." }));
    return;
  }
  const time = (at) => {
    const d = new Date(at);
    const hm = `${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`;
    return d.toDateString() === new Date().toDateString() ? hm : `${d.getDate()}.${d.getMonth() + 1}. ${hm}`;
  };
  const shown = showAllHistory ? entries : entries.slice(0, 8);
  box.replaceChildren(
    ...shown.map((entry, i) => el("div", { class: "history-row" },
      el("span", { class: "history-time", text: time(entry.at) }),
      el("span", { class: "history-label", text: entry.label }),
      el("button", {
        type: "button", class: "btn-ghost",
        title: i ? `Angrer også de ${i} nyere endringene over` : "Angre denne endringen",
        text: i ? `Angre hit (${i + 1})` : "Angre",
        onclick: () => undoSteps(i + 1),
      }))),
    ...(entries.length > 8 ? [el("button", {
      type: "button", class: "btn-ghost history-more",
      text: showAllHistory ? "Vis færre" : `Vis alle ${entries.length}`,
      onclick: () => { showAllHistory = !showAllHistory; renderHistory(); },
    })] : []),
  );
}
let showAllHistory = false;

// ---- Toast ----

let toastTimer = null;
let toastUndo = null;
function showToast(message, undo) {
  toastUndo = undo;
  document.getElementById("toastMsg").textContent = message;
  document.getElementById("toastUndo").hidden = !undo;
  document.getElementById("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 5000);
}
function hideToast() {
  document.getElementById("toast").hidden = true;
  toastUndo = null;
}
document.getElementById("toastUndo").addEventListener("click", () => {
  const undo = toastUndo;
  hideToast();
  if (undo) undo();
});

// ---- Example data ----

// kind, name, category, subcategory, type, frequency, amount, due day, due month
const SEED_ITEMS = [
  ["income", "Lønn hovedjobb", "Arbeid", "Hovedjobb", "fixed", 1, 32000, 20],
  ["income", "Ekstrajobb", "Arbeid", "Ekstrajobb", "variable", 1, 4000, 12],
  ["income", "Barnetrygd", "Offentlig", "NAV", "fixed", 1, 1766, 20],
  ["expense", "Husleie/lån", "Bolig", "Husleie/lån", "fixed", 1, 12000, 1],
  ["expense", "Felleskostnader", "Bolig", "Fellesutgifter", "fixed", 1, 3000, 1],
  ["expense", "Kommunale avgifter", "Bolig", "Fellesutgifter", "fixed", 3, 3000, 20, 2],
  ["expense", "Strøm", "Bolig", "Strøm og nett", "variable", 1, 1500, 15],
  ["expense", "Internett", "Bolig", "Strøm og nett", "fixed", 1, 600, 10],
  ["expense", "Mobil", "Kommunikasjon", "Mobil", "variable", 1, 400, 20],
  ["expense", "Innboforsikring", "Forsikring", "Bolig", "fixed", 12, 3000, 1, 3],
  ["expense", "Bilforsikring", "Forsikring", "Kjøretøy", "fixed", 12, 9000, 1, 1],
  ["expense", "Reiseforsikring", "Forsikring", "Person", "fixed", 12, 1500, 15, 6],
  ["expense", "Ulykkesforsikring", "Forsikring", "Person", "fixed", 12, 1200, 1, 9],
  ["expense", "Livsforsikring", "Forsikring", "Person", "fixed", 1, 250, 1],
  ["expense", "Netflix", "Abonnement", "Strømmetjenester", "fixed", 1, 199, 5],
  ["expense", "HBO Max", "Abonnement", "Strømmetjenester", "fixed", 1, 149, 12],
  ["expense", "Disney+", "Abonnement", "Strømmetjenester", "fixed", 1, 129, 18],
  ["expense", "Spotify", "Abonnement", "Musikk", "fixed", 1, 129, 22],
  ["expense", "Treningssenter", "Abonnement", "Trening", "fixed", 1, 499, 1],
  ["expense", "Kollektivkort", "Transport", "Kollektiv", "fixed", 1, 850, 1],
  ["expense", "Drivstoff/bompenger", "Transport", "Bil", "variable", 1, 1500],
  ["expense", "Fagforening", "Annet", "Medlemskap", "fixed", 1, 450, 20],
];

function seed() {
  Store.batch("Eksempelposter", () => SEED_ITEMS.forEach(([kind, name, category, subcategory, type, frequency, amount, due_day, due_month], i) =>
    Store.saveItem({ kind, name, category, subcategory, type, frequency, amount, due_day, due_month, sort: i, unsure: true,
      review: kind === "expense" && isSubscriptionCategory(category) })));
  render();
}

// ---- Navigation ----

function setTab(tab) {
  currentTab = tab;
  localStorage.setItem("draupnir-tab", tab);
  for (const b of document.querySelectorAll(".tab")) {
    b.classList.toggle("active", b.dataset.tab === tab);
  }
  for (const v of document.querySelectorAll(".view")) {
    v.hidden = v.id !== `view-${tab}`;
  }
  document.getElementById("topbar").hidden = tab === "items" || tab === "settings" || tab === "spar";
  render();
}

function render() {
  pendingRender = false;
  renderPersonFilter();
  const label = document.getElementById("monthLabel");
  label.textContent = monthTitle(viewYm);
  label.classList.toggle("is-current", viewYm === ymOf(new Date()));
  if (typeof renderSealBanner === "function") renderSealBanner();
  if (typeof renderAdvances === "function") renderAdvances();
  if (currentTab === "overview") renderOverview();
  else if (currentTab === "month") renderMonth();
  else if (currentTab === "settings") { renderSettings(); if (typeof renderSealSettings === "function") renderSealSettings(); }
  else if (currentTab === "spar") renderSpar();
  else renderItems();
  if (currentTab !== "overview") renderSoon(); // keeps the app icon badge current
  checkMilestones();
  scheduleNotifyWrite();
  Vim.afterRender();
}

// Shared by the buttons and the keyboard bindings
function goMonth(delta) {
  viewYm = shiftYm(viewYm, delta);
  render();
}
function goToday() {
  viewYm = ymOf(new Date());
  render();
}
function cyclePersonFilter() {
  const order = ["all", ...Store.people().map((p) => p.id), "shared"];
  if (order.length <= 2) return;
  setPersonFilter(order[(order.indexOf(personFilter) + 1) % order.length]);
}

// Don't redraw under the user's fingers when sync brings in new rows
function renderFromSync() {
  const active = document.activeElement;
  if (dialog.open || purchaseDialog.open || (active?.matches("input") && active.closest(".main"))) {
    pendingRender = true;
  } else {
    render();
  }
}

// ---- Light / dark, per device ----

const THEME_KEY = "draupnir-theme";
const darkQuery = matchMedia("(prefers-color-scheme: dark)");

function currentTheme() {
  try { return localStorage.getItem(THEME_KEY) || "system"; } catch { return "system"; }
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") root.dataset.theme = theme;
  else delete root.dataset.theme;
  const dark = theme === "dark" || (theme !== "light" && darkQuery.matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? "#18171b" : "#f6f4f8";
  for (const b of document.querySelectorAll("#themeSeg button")) {
    const on = b.dataset.value === theme;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", String(on));
  }
}

// ---- Folding the cards lower on Oversikt ----
// The heading is the button (its text may change, e.g. «Året 2026»). Less
// used cards start folded; the choice is kept per device ("*": all open).

const OVERVIEW_FOLD_KEY = "draupnir-overview-open";
const OVERVIEW_FOLDED_BY_DEFAULT = new Set(["year", "trendCard", "due", "price", "peopleCard"]);

function initOverviewFold() {
  let state = {};
  try { state = JSON.parse(localStorage.getItem(OVERVIEW_FOLD_KEY)) || {}; } catch { /* defaults */ }
  for (const card of document.querySelectorAll(".overview-grid > .card")) {
    const h2 = card.querySelector(":scope > h2");
    if (!h2) continue;
    const key = card.id || [...card.classList].find((c) => c.endsWith("-card"))?.replace(/-card$/, "") || h2.textContent.trim();
    card.dataset.fold = key;
    card.classList.add("foldable");
    h2.tabIndex = 0;
    h2.setAttribute("role", "button");
    const set = (open, save) => {
      card.classList.toggle("folded", !open);
      h2.setAttribute("aria-expanded", String(open));
      if (!save) return;
      state[key] = open;
      try { localStorage.setItem(OVERVIEW_FOLD_KEY, JSON.stringify(state)); } catch { /* this session only */ }
    };
    set(state["*"] ?? state[key] ?? !OVERVIEW_FOLDED_BY_DEFAULT.has(key), false);
    h2.addEventListener("click", () => set(card.classList.contains("folded"), true));
    h2.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); h2.click(); } });
  }
}

// ---- Folding the cards in Oppsett ----
// Folded by default, they take a lot of room. Which are open is kept per
// device ("*" = all). A card opens by itself when something in it is focused.

const SETTINGS_OPEN_KEY = "draupnir-settings-open";
let settingsOpen = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(SETTINGS_OPEN_KEY)) || []); } catch { return new Set(); }
})();

function settingsCards() {
  return [...document.querySelectorAll("#view-settings .card.settings")];
}
function settingsCardKey(card) {
  return card.dataset.fold;
}
function setSettingsCardOpen(card, open, save = true) {
  card.classList.toggle("folded", !open);
  card.querySelector(".settings-fold").setAttribute("aria-expanded", String(open));
  if (!save) return;
  if (settingsOpen.has("*")) { settingsOpen = new Set(settingsCards().map(settingsCardKey)); }
  if (open) settingsOpen.add(settingsCardKey(card)); else settingsOpen.delete(settingsCardKey(card));
  try { localStorage.setItem(SETTINGS_OPEN_KEY, JSON.stringify([...settingsOpen])); } catch { /* this session only */ }
  updateFoldSettingsBtn();
}
function updateFoldSettingsBtn() {
  const allOpen = settingsCards().every((c) => !c.classList.contains("folded"));
  document.getElementById("foldSettingsBtn").textContent = allOpen ? "Skjul alle" : "Vis alle";
}
// Opens the card holding `node` (e.g. before focusing a field in it)
function openSettingsCardOf(node) {
  const card = node?.closest?.(".card.settings");
  if (card?.classList.contains("folded")) setSettingsCardOpen(card, true);
}

function initSettingsFold() {
  // Cards in alphabetical order by their heading (Norwegian: Æ, Ø, Å last)
  const view = document.getElementById("view-settings");
  const title = (c) => c.querySelector(":scope > h2").textContent.trim();
  settingsCards().sort((a, b) => title(a).localeCompare(title(b),"nb")).forEach((c) => view.appendChild(c));
  for (const card of settingsCards()) {
    const h2 = card.querySelector(":scope > h2");
    const title = h2.textContent.trim();
    card.dataset.fold = title;
    const button = el("button", { type: "button", class: "settings-fold", "aria-expanded": "true",
      onclick: () => setSettingsCardOpen(card, card.classList.contains("folded")) },
    el("span", { class: "chevron", "aria-hidden": "true" }), el("span", { text: title }));
    h2.replaceChildren(button);
    setSettingsCardOpen(card, settingsOpen.has("*") || settingsOpen.has(title), false);
  }
  updateFoldSettingsBtn();
  document.getElementById("foldSettingsBtn").addEventListener("click", () => {
    const open = settingsCards().some((c) => c.classList.contains("folded"));
    for (const card of settingsCards()) setSettingsCardOpen(card, open);
  });
  document.getElementById("view-settings").addEventListener("focusin", (e) => openSettingsCardOf(e.target));
}

function initTheme() {
  applyTheme(currentTheme());
  document.getElementById("themeSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    try {
      if (b.dataset.value === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, b.dataset.value);
    } catch { /* applies until reload */ }
    applyTheme(b.dataset.value);
  });
  // «System» follows a system switch while the app is open
  darkQuery.addEventListener("change", () => applyTheme(currentTheme()));
}

async function main() {
  initAppLock();
  await Store.init();
  Store.onChange = scheduleSync;
  // Rules made from SpareBank 1's card line alone sent every such purchase to one item
  if (typeof isEmptyBankRule === "function") Store.dropImportRules(Store.importRules().map((r) => r.id).filter(isEmptyBankRule));

  for (const b of document.querySelectorAll(".tab[data-tab]")) {
    b.addEventListener("click", () => setTab(b.dataset.tab));
  }
  document.getElementById("prevMonthBtn").addEventListener("click", () => goMonth(-1));
  document.getElementById("nextMonthBtn").addEventListener("click", () => goMonth(1));
  document.getElementById("monthLabel").addEventListener("click", goToday);
  document.getElementById("addItemBtn").addEventListener("click", () => openItemDialog(null));
  document.getElementById("meSelect").addEventListener("change", (e) => {
    me = e.target.value;
    localStorage.setItem("draupnir-me", me);
    render();
    if (typeof initSeal === "function") initSeal();
  });
  document.getElementById("addPersonForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("newPersonName");
    const name = input.value.trim();
    if (!name) return;
    Store.savePerson({ name, sort: Store.people().length });
    input.value = "";
    render();
  });
  const newAccountType = document.getElementById("newAccountType");
  newAccountType.addEventListener("change", () => { newAccountType.dataset.touched = "1"; });
  document.getElementById("newAccountName").addEventListener("input", (e) => {
    if (newAccountType.dataset.touched || !featureOn("autosuggest")) return;
    newAccountType.value = guessAccountType(e.target.value) || "bills";
  });
  document.getElementById("addAccountForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("newAccountName");
    const name = input.value.trim();
    if (!name) return;
    const numberInput = document.getElementById("newAccountNumber");
    const number = readAccountNumber(numberInput);
    if (number === null) { numberInput.focus(); return; }
    Store.saveAccount({
      name, sort: Store.accounts().length, number,
      type: document.getElementById("newAccountType").value,
      person_id: document.getElementById("newAccountPerson").value || null,
    });
    input.value = "";
    numberInput.value = "";
    delete newAccountType.dataset.touched;
    render();
  });
  document.getElementById("foldAllBtn").addEventListener("click", () => {
    setCollapsed(foldAllKeys, !foldAllKeys.every((k) => collapsedGroups.has(k)));
  });
  document.getElementById("addCardForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("newCardName");
    const name = input.value.trim();
    if (!name) return;
    const last4 = document.getElementById("newCardLast4");
    const digits = last4.value.replace(/\D/g, "");
    if (digits && digits.length !== 4) { last4.classList.add("invalid"); last4.focus(); return; }
    Store.saveCard({ name, bank: document.getElementById("newCardBank").value, last4: digits || null,
      account_id: document.getElementById("newCardAccount").value || null, sort: Store.cards().length });
    input.value = "";
    last4.value = "";
    document.getElementById("newCardBank").value = "";
    render();
  });
  document.getElementById("seedBtn").addEventListener("click", seed);
  document.querySelector(".main").addEventListener("focusout", () => {
    setTimeout(() => { if (pendingRender) renderFromSync(); }, 0);
  });
  dialog.addEventListener("close", () => { if (pendingRender) render(); });

  // One part failing must not stop the rest of the app from starting
  const safely = (name, fn) => { try { fn(); } catch (e) { console.error(`${name} failed to start:`, e); } };
  safely("dialog", initDialog);
  safely("price editor", initPriceEditor);
  safely("goals", initGoals);
  safely("loans", initLoans);
  safely("bank import", initBankImport);
  safely("purchases", initPurchases);
  safely("receipts", initReceipts);
  safely("invoices", initInvoices);
  safely("theme", initTheme);
  safely("settings fold", initSettingsFold);
  safely("overview fold", initOverviewFold);
  safely("items view", initItemsView);
  safely("keyboard", () => Vim.init());
  safely("export", () => initExport({ getYm: () => viewYm, onImported: render, showToast }));
  safely("notifications", initNotify);
  safely("manual", initManual);
  safely("whats new", initWhatsNew);
  safely("privacy", initPrivacy);
  safely("transfers", initTransfer);
  safely("seal", initSeal);
  safely("search", initSearch);
  safely("exchange rates", initFx);
  safely("bank", initBank);
  safely("earmark rests", fillRestGoals);
  safely("household", initHousehold);
  safely("sync", () => initSync(renderFromSync));
  safely("backup", () => Backup.init());
  setTab(["overview", "month", "items", "spar", "settings"].includes(currentTab) ? currentTab : "overview");
}

main().catch((e) => {
  console.error(e);
  document.body.prepend(el("div", { class: "fatal", text: `Appen kunne ikke starte: ${e.message}` }));
});
