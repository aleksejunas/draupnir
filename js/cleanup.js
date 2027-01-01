// «Rydd opp» (Oppsett): what is left over from earlier versions and manual
// times. Four lists, each found from the data and acted on one row at a time:
//   - bank rules: which bank text goes to which item, to change or delete
//   - amounts typed in that override what invoices or the bank give
//   - items nothing has been seen for lately (invoice, bank, purchase)
//   - items with nearly the same name
// Nothing is changed without a tap, and every change can be undone.

const CLEANUP_MONTHS = 3; // «lately» for items with no activity
const CLEANUP_LOOKBACK = 12; // how far back typed-in amounts and activity are read
const CLEANUP_UNTOUCHED_MS = 30 * 24 * 3600 * 1000; // new or just edited items are left alone

// Rules learned for other things (stores, goods, tags) have a prefix
const isBankRule = (id) => !/^(butikk|vare|merke):/.test(id);

// One row per bank text: the general rule and the ones for a single account.
// `problem`: why it may be wrong (the item is deleted or cancelled)
function cleanupRules(rules = Store.importRules(), items = Store.items()) {
  const byId = new Map(items.map((it) => [it.id, it]));
  const groups = new Map();
  for (const r of rules.filter((x) => isBankRule(x.id))) {
    const at = r.id.indexOf("@konto:");
    const text = at < 0 ? r.id : r.id.slice(0, at);
    if (!groups.has(text)) groups.set(text, { text, ids: [], targets: [] });
    const g = groups.get(text);
    g.ids.push(r.id);
    g.targets.push({ accountId: at < 0 ? null : r.id.slice(at + 7), item: byId.get(r.item_id) || null });
  }
  const out = [];
  for (const g of groups.values()) {
    // Another person's private item: not shown on this device
    if (g.targets.some((t) => t.item && isHiddenPrivate(t.item))) continue;
    const general = g.targets.find((t) => !t.accountId) || g.targets[0];
    const problem = g.targets.some((t) => !t.item) ? "posten finnes ikke lenger"
      : g.targets.some((t) => isArchived(t.item)) ? "posten er sagt opp"
        : new Set(g.targets.map((t) => t.item.id)).size > 1 ? "går til forskjellige poster" : "";
    out.push({ ...g, item: general.item, problem });
  }
  return out.sort((a, b) => (!!b.problem - !!a.problem) || a.text.localeCompare(b.text, "nb"));
}

// Months (from the start month, at most a year back) where an amount typed in
// wins over a different one from the month's invoices or the bank
function cleanupOverrides(now = todayYm()) {
  const out = [];
  const items = new Map(choosableItems().map((it) => [it.id, it]));
  for (let i = 0; i < CLEANUP_LOOKBACK; i++) {
    const ym = shiftYm(now, -i);
    if (beforeStart(ym)) break;
    const acts = Store.actualsFor(ym);
    for (const [id, src] of acts.source) {
      const it = items.get(id);
      if (!it || src !== "manual" || !acts.computed.has(id)) continue;
      const typed = acts.get(id);
      const computed = acts.computed.get(id);
      if (typed !== computed) out.push({ item: it, ym, typed, computed });
    }
  }
  return out;
}

// Seen this month: an invoice, a bank transaction or a purchase
function seenIn(acts, id) {
  return (acts.computed.get(id) || 0) !== 0 || (acts.purchases.get(id)?.sum || 0) > 0;
}

// Monthly items not seen for CLEANUP_MONTHS months. `before`: it was seen
// earlier in the year (stopped), else never seen at all. Only when the bank
// has given transactions this long, so a new household isn't told to cancel
// everything. Items kept with «Behold», new or just edited ones are left out.
function cleanupDead(now = todayYm(), nowMs = Date.now()) {
  const keep = new Set(Store.setting("cleanup_keep") || []);
  const months = Array.from({ length: CLEANUP_LOOKBACK }, (_, i) => shiftYm(now, -i));
  const acts = months.map((ym) => Store.actualsFor(ym));
  const bankSince = [Store.setting("cleanup_bank_since"), Store.firstTransactionYm()].filter(Boolean).sort()[0] || null;
  const covered = !!bankSince && bankSince <= shiftYm(now, -(CLEANUP_MONTHS - 1));
  if (!covered) return [];
  return choosableItems().filter((it) => !isArchived(it) && !it.once_date && !it.interval_days
    && (it.frequency || 1) === 1 && !keep.has(it.id) && !(nowMs - (it.updated_at || 0) < CLEANUP_UNTOUCHED_MS))
    .map((it) => {
      const recent = acts.slice(0, CLEANUP_MONTHS).some((a) => seenIn(a, it.id));
      const lastIdx = acts.findIndex((a) => seenIn(a, it.id));
      return recent ? null : { item: it, last: lastIdx < 0 ? null : months[lastIdx] };
    })
    .filter(Boolean)
    .sort((a, b) => (a.last ? 0 : 1) - (b.last ? 0 : 1) || a.item.name.localeCompare(b.item.name, "nb"));
}

// The earliest month the bank has given transactions for (kept, so it holds
// after old transactions are cleaned away)
function noteBankCoverage() {
  const first = Store.firstTransactionYm ? Store.firstTransactionYm() : null;
  const known = Store.setting("cleanup_bank_since");
  if (first && (!known || first < known)) Store.setSetting("cleanup_bank_since", first);
}

// A name as letters only, without the words every item could have
function nameKey(name) {
  return String(name || "").toLowerCase()
    .replace(/\b(forbruk|regning|post|faktura|abonnement)\b/g, "")
    .replace(/[^a-zæøå]/g, "");
}

// Two names one letter apart (one letter added, dropped or changed), or one
// inside the other: «Lading» and «Ellading»
function nearlySame(a, b) {
  if (a.length < 4 || b.length < 4) return false;
  if (a.includes(b) || b.includes(a)) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
}

// Pairs of items, of the same kind, that may be the same thing. «Ikke
// duplikater» keeps a pair out of the list
function cleanupDuplicates() {
  const not = new Set(Store.setting("cleanup_notdup") || []);
  const items = choosableItems().filter((it) => !isArchived(it));
  const keys = items.map((it) => nameKey(it.name));
  const out = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.kind !== b.kind || not.has(pairKey(a.id, b.id))) continue;
      if (nearlySame(keys[i], keys[j])) out.push([a, b]);
    }
  }
  return out;
}
const pairKey = (a, b) => [a, b].sort().join("|");

// ---- The card ----

let cleanupAllRules = false;
let cleanupFilter = "";

function itemPicker(current, label, onpick, fits = () => true) {
  const items = choosableItems().filter(fits).sort((a, b) => a.name.localeCompare(b.name, "nb"));
  const sel = el("select", { "aria-label": label },
    current ? null : el("option", { value: "", text: "Velg post …", selected: true }),
    ...items.map((it) => el("option", { value: it.id, selected: it.id === current?.id || null,
      text: `${it.name}${isArchived(it) ? " (sagt opp)" : ""}` })));
  sel.addEventListener("change", () => { if (sel.value) onpick(sel.value); });
  return sel;
}

function ruleRow(r) {
  const accounts = r.targets.filter((t) => t.accountId)
    .map((t) => Store.accounts().find((a) => a.id === t.accountId)?.name).filter(Boolean);
  const move = (itemId) => {
    const label = `Bankregel «${r.text}» → ${Store.item(itemId)?.name || ""}`;
    Store.batch(label, () => { for (const id of r.ids) Store.setImportRule(id, itemId); });
    showToast(label, () => { undoSteps(1); render(); });
    render();
  };
  const remove = el("button", { type: "button", class: "icon-btn", text: "×", "aria-label": `Slett bankregelen «${r.text}»`,
    onclick: () => {
      const label = `Slettet bankregelen «${r.text}»`;
      Store.batch(label, () => { for (const id of r.ids) Store.deleteImportRule(id); });
      showToast(label, () => { undoSteps(1); render(); });
      render();
    } });
  return el("div", { class: `cleanup-row${r.problem ? " is-problem" : ""}` },
    el("div", { class: "row-text" },
      el("div", { class: "row-name cleanup-rule-text", text: r.text }),
      el("div", { class: "row-meta", text: [accounts.length ? `på ${accounts.join(", ")}` : "", r.problem].filter(Boolean).join(" · ") })),
    el("div", { class: "cleanup-actions" }, itemPicker(r.item, `Post for «${r.text}»`, move), remove));
}

function overrideRow(o) {
  return el("div", { class: "cleanup-row" },
    el("div", { class: "row-text" },
      el("div", { class: "row-name", text: `${o.item.name} · ${monthYear(o.ym)}` }),
      el("div", { class: "row-meta", text: `Skrevet inn ${kr(o.typed)}, fakturaene eller banken gir ${kr(o.computed)}` })),
    el("div", { class: "cleanup-actions" },
      el("button", { type: "button", class: "btn-ghost small-btn", text: `Bruk ${kr(o.computed)}`,
        onclick: () => {
          Store.setActual(o.item.id, o.ym, null);
          showToast(`Bruker beregnet beløp for ${o.item.name}`, () => { undoSteps(1); render(); });
          render();
        } })));
}

function deadRow(d) {
  const keep = () => {
    Store.setSetting("cleanup_keep", [...(Store.setting("cleanup_keep") || []), d.item.id], `Beholder «${d.item.name}»`);
    render();
  };
  const last = d.last || shiftYm(todayYm(), -1);
  return el("div", { class: "cleanup-row" },
    el("div", { class: "row-text" },
      el("div", { class: "row-name", text: d.item.name }),
      el("div", { class: "row-meta", text: d.last ? `sist sett ${monthYear(d.last)}` : "aldri sett i banken, på en faktura eller et kjøp" })),
    el("div", { class: "cleanup-actions" },
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Si opp", onclick: () => cancelItem(d.item, last) }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Behold", onclick: keep })));
}

function duplicateRow([a, b]) {
  const not = () => {
    Store.setSetting("cleanup_notdup", [...(Store.setting("cleanup_notdup") || []), pairKey(a.id, b.id)], "Ikke duplikater");
    render();
  };
  const desc = (it) => `${it.name} (${kr(amountAt(it, todayYm()))}${it.category ? `, ${it.category}` : ""})`;
  return el("div", { class: "cleanup-row" },
    el("div", { class: "row-text" },
      el("div", { class: "row-name", text: `${a.name} og ${b.name}` }),
      el("div", { class: "row-meta", text: `${desc(a)} · ${desc(b)}` })),
    el("div", { class: "cleanup-actions" },
      el("button", { type: "button", class: "btn-ghost small-btn", text: `Åpne ${a.name}`, onclick: () => openItemDialog(Store.item(a.id)) }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: `Åpne ${b.name}`, onclick: () => openItemDialog(Store.item(b.id)) }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Slå sammen …", onclick: () => openMergeDialog(a, b) }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Ikke duplikater", onclick: not })));
}

// ---- Merging two items ----

// Why two items can't be merged, or "" if they can
function mergeBlock(from, to) {
  if (!from || !to || from.id === to.id) return "Velg en annen post.";
  if (from.kind !== to.kind) return "En inntekt og en utgift kan ikke slås sammen.";
  if (!!from.private !== !!to.private || (from.private && from.person_id !== to.person_id)) return "En privat post kan bare slås sammen med en annen privat post som tilhører samme person.";
  return "";
}

function mergeInto(from, to) {
  const why = mergeBlock(from, to);
  if (why) { showToast(why); return false; }
  const label = `Slo sammen «${from.name}» med «${to.name}»`;
  Store.mergeItems(from.id, to.id, label);
  showToast(label, () => { undoSteps(1); render(); });
  render();
  return true;
}

// «Slå sammen …»: which item to keep (the other's purchases, bank
// transactions, invoices and bank rules move to it). With `other` the choice
// is between the two; without, any item of the same kind.
function openMergeDialog(item, other = null) {
  let d = document.getElementById("mergeDialog");
  if (!d) { d = el("dialog", { id: "mergeDialog", "aria-labelledby": "mergeTitle" }); document.body.append(d); }
  const choices = other ? [item, other]
    : choosableItems().filter((it) => it.id !== item.id && it.kind === item.kind).sort((a, b) => a.name.localeCompare(b.name, "nb"));
  const keep = el("select", { id: "mergeKeep", "aria-label": "Posten som beholdes" },
    other ? null : el("option", { value: "", text: "Velg post …", selected: true }),
    ...choices.map((it, i) => el("option", { value: it.id, text: it.name, selected: other && i === 0 || null })));
  const effect = el("p", { class: "hint" });
  const go = el("button", { type: "button", class: "btn-primary", text: "Slå sammen" });
  const pair = () => {
    const to = Store.item(keep.value);
    const from = other ? Store.item(keep.value === item.id ? other.id : item.id) : item;
    return { from, to };
  };
  const update = () => {
    const { from, to } = pair();
    const why = to ? mergeBlock(from, to) : "Velg posten som skal beholdes.";
    go.disabled = !!why;
    if (why) { effect.textContent = why; return; }
    const purchases = Store.purchases({ itemId: from.id }).length;
    const invoices = Store.invoices().filter((r) => r.item_id === from.id).length;
    const what = [purchases ? `${purchases} kjøp` : "", invoices ? `${invoices} ${invoices === 1 ? "faktura" : "fakturaer"}` : ""].filter(Boolean).join(", ");
    effect.textContent = `${what ? `${what}, ` : ""}banktransaksjoner, bankregler og beløp du har skrevet inn på «${from.name}» flyttes til «${to.name}», og «${from.name}» slettes. «${to.name}» beholder navn, budsjett og innstillinger. Kan angres.`;
  };
  keep.addEventListener("change", update);
  go.onclick = () => { const { from, to } = pair(); if (mergeInto(from, to)) d.close(); };
  d.replaceChildren(
    el("h2", { id: "mergeTitle", text: other ? "Slå sammen to poster" : `Slå sammen «${item.name}» med …` }),
    el("div", { class: "field" }, el("label", { for: "mergeKeep", text: other ? "Behold" : "Flytt alt til" }), keep),
    effect,
    el("div", { class: "dialog-actions" },
      el("button", { type: "button", class: "btn-ghost", text: "Avbryt", onclick: () => d.close() }), go));
  update();
  d.showModal();
}

// ---- Purchases from the card line ----
// Before v177 every purchase SpareBank 1 gave as a bare card line
// ("*3270 10.12 NOK 181.40 REMA 1000 GRORUD") had the same rule, so they all
// went to the item chosen for the first one. Listed until looked over.
function cleanupCardPurchases() {
  const ok = new Set(Store.setting("cleanup_card_ok") || []);
  const start = startYm();
  return Store.purchases().filter((p) => p.source === "bank" && isCardLine(p.store) && !ok.has(p.id)
    && !isHiddenPurchase(p) && (!start || p.ym >= start));
}

function cardPurchaseRow(p) {
  const item = Store.item(p.item_id);
  const label = `«${cardText(p.store)}» ${Number(p.date.slice(8))}.${Number(p.date.slice(5, 7))}.`;
  const spending = (it) => it.kind === "expense" && itemMode(it) === "spending";
  const move = (itemId) => {
    const text = `Kjøp ${label} → ${Store.item(itemId)?.name || ""}`;
    Store.batch(text, () => {
      Store.setPurchaseItem(p.id, itemId, text);
      Store.setSetting("cleanup_card_ok", [...(Store.setting("cleanup_card_ok") || []), p.id]);
    });
    showToast(text, () => { undoSteps(1); render(); });
    render();
  };
  const remove = el("button", { type: "button", class: "icon-btn", text: "×", "aria-label": `Slett kjøpet ${label}`,
    onclick: () => {
      const text = `Slettet kjøpet ${label} (${kr(p.amount)})`;
      Store.deleteReceipt(p.receipt_id, text);
      showToast(text, () => { undoSteps(1); render(); });
      render();
    } });
  return el("div", { class: "cleanup-row" },
    el("div", { class: "row-text" },
      el("div", { class: "row-name", text: `${cardText(p.store)} · ${kr(p.amount)}` }),
      el("div", { class: "row-meta", text: `${Number(p.date.slice(8))}. ${monthYear(p.ym)}` })),
    el("div", { class: "cleanup-actions" }, itemPicker(item, `Post for kjøpet ${label}`, move, spending), remove));
}

function cardPurchasesOk(list) {
  return el("button", { type: "button", class: "btn-ghost small-btn", text: "Resten ser riktig ut",
    onclick: () => {
      const text = "Kjøp fra kortlinjen sett over";
      Store.batch(text, () => Store.setSetting("cleanup_card_ok", [...(Store.setting("cleanup_card_ok") || []), ...list.map((p) => p.id)]));
      showToast(text, () => { undoSteps(1); render(); });
      render();
    } });
}

function cleanupSection(title, hint, rows, empty, extra = null) {
  return [
    el("h3", { class: "settings-sub", text: `${title}${rows.length ? ` (${rows.length})` : ""}` }),
    el("p", { class: "muted small", text: rows.length ? hint : empty }),
    extra,
    ...rows,
  ].filter(Boolean);
}

// The rule list on its own, so typing in the search field doesn't rebuild the
// field (it would lose focus, and vim keys would take the next letters)
function cleanupRuleList(rules) {
  const q = cleanupFilter.trim().toLowerCase();
  const matching = rules.filter((r) => !q || r.text.includes(q) || (r.item?.name || "").toLowerCase().includes(q));
  const shown = cleanupAllRules || q ? matching : matching.filter((r) => r.problem);
  const toggle = !q && rules.length > shown.length
    ? el("button", { type: "button", class: "link-btn small", text: `Vis alle ${rules.length} bankreglene`, onclick: () => { cleanupAllRules = true; renderCleanup(); } })
    : null;
  const empty = shown.length ? null : el("p", { class: "muted small",
    text: !rules.length ? "Ingen bankregler ennå." : q ? "Ingen bankregler passer." : "Ingen bankregler peker på slettede eller oppsagte poster. Søk eller vis alle for å se dem." });
  return [toggle, empty, ...shown.map(ruleRow)].filter(Boolean);
}

function renderCleanup() {
  const box = document.getElementById("cleanupBox");
  if (!box) return;
  noteBankCoverage();
  const rules = cleanupRules();
  const list = el("div", { class: "cleanup-rule-list" }, ...cleanupRuleList(rules));
  const filter = el("input", { type: "search", class: "cleanup-filter", placeholder: "Søk i bankreglene, f.eks. onepark",
    value: cleanupFilter, "aria-label": "Søk i bankreglene", "data-focus-key": "cleanup-filter" });
  filter.addEventListener("input", () => { cleanupFilter = filter.value; list.replaceChildren(...cleanupRuleList(rules)); });
  const overrides = cleanupOverrides();
  const dead = cleanupDead();
  const dups = cleanupDuplicates();
  const cards = cleanupCardPurchases();
  box.replaceChildren(
    ...(cards.length ? cleanupSection("Kjøp fra kortlinjen",
      "Kjøp der banken bare ga kortlinjen («3270 10.12 NOK …»). Før v177 havnet alle disse på samme post. Flytt det som står feil, slett det som ikke er et kjøp (som en overføring til Revolut), og trykk «Resten ser riktig ut».",
      cards.map(cardPurchaseRow), "", cardPurchasesOk(cards)) : []),
    el("h3", { class: "settings-sub", text: `Bankregler${rules.length ? ` (${rules.length})` : ""}` }),
    el("p", { class: "muted small", text: "Hvilken tekst fra banken som føres på hvilken post. Velg en annen post, eller slett regelen med ×, så kommer neste trekk i «Til godkjenning»." }),
    el("div", { class: "cleanup-rule-tools" }, filter),
    list,
    ...cleanupSection("Beløp du har skrevet inn",
      "Måneder der et beløp du skrev inn, vinner over det fakturaene eller banken gir.",
      overrides.map(overrideRow), "Ingen beløp du har skrevet inn, er forskjellige fra fakturaene eller banken."),
    ...cleanupSection("Poster uten aktivitet",
      `Ikke sett på en faktura, i banken eller på et kjøp de siste ${CLEANUP_MONTHS} månedene. Si opp det du ikke har lenger, eller behold det.`,
      dead.map(deadRow), Store.setting("cleanup_bank_since") ? "Alle postene har vært i bruk nylig." : "Vises når banken har hentet transaksjoner i minst tre måneder."),
    ...cleanupSection("Mulige duplikater",
      "Poster med nesten samme navn. Åpne dem og slett den ene, eller trykk «Ikke duplikater».",
      dups.map(duplicateRow), "Ingen poster med nesten samme navn."),
  );
}
