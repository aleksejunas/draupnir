// Search everything that has been logged: purchases (store, item, the lines
// read from receipts, amount) and the budget items themselves.
// Opened from the 🔍 buttons, or "/" with the keyboard.

const SEARCH_LIMIT = 200; // purchases shown; the sum still covers every hit

// All words must match; a number also matches an amount exactly
function searchTerms(query) {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

function termMatches(term, text, amounts) {
  if (text.includes(term)) return true;
  const n = Number(term.replace(/[\s.]/g, "").replace(",", "."));
  return Number.isFinite(n) && /\d/.test(term) && amounts.some((a) => Math.round(a) === Math.round(n));
}

// -> { purchases: [{ p, item, lines, hitLines }], items: [item], total }
function searchAll(query) {
  const terms = searchTerms(query);
  if (!terms.length) return { purchases: [], items: [], total: 0 };
  const items = new Map(Store.items().map((it) => [it.id, it]));
  const visible = (it) => it && !isHiddenPrivate(it);

  const purchases = [];
  for (const p of Store.purchases()) {
    const item = items.get(p.item_id);
    if (!visible(item) || isHiddenPurchase(p)) continue;
    let lines = [];
    try { lines = p.lines ? JSON.parse(p.lines) : []; } catch {}
    if (!Array.isArray(lines)) lines = [];
    const head = `${p.store} ${item.name} ${item.category} ${item.subcategory}`.toLowerCase();
    const lineText = lines.map((l) => (l.text || "").toLowerCase());
    // A term may hit the purchase itself or any of its lines
    const ok = terms.every((t) => termMatches(t, head, [p.amount])
      || lines.some((l, i) => termMatches(t, lineText[i], [l.amount ?? NaN])));
    if (!ok) continue;
    // Lines that hit a term are shown (and summed) on their own
    const hitLines = lines.filter((l, i) => terms.some((t) => termMatches(t, lineText[i], [l.amount ?? NaN])));
    purchases.push({ p, item, lines, hitLines });
  }

  const itemHits = [...items.values()].filter((it) => visible(it) && !it.deleted && terms.every((t) =>
    termMatches(t, `${it.name} ${it.category} ${it.subcategory} ${it.currency || ""} ${it.note || ""}`.toLowerCase(),
      it.currency ? [it.amount, amountAt(it, todayYm())] : [it.amount])));

  // What the hits cost: matched lines where the hit is on the lines only, else the whole purchase
  const total = purchases.reduce((s, h) => {
    const head = `${h.p.store} ${h.item.name} ${h.item.category} ${h.item.subcategory}`.toLowerCase();
    const headHit = terms.every((t) => termMatches(t, head, [h.p.amount]));
    return s + (headHit || !h.hitLines.length ? h.p.amount : h.hitLines.reduce((a, l) => a + (l.amount || 0), 0));
  }, 0);
  return { purchases, items: itemHits, total };
}

function searchDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d}. ${MONTH_NAMES[m - 1].slice(0, 3)}.${y === new Date().getFullYear() ? "" : ` ${y}`}`;
}

function renderSearch() {
  const query = document.getElementById("searchInput").value;
  const box = document.getElementById("searchResults");
  const { purchases, items, total } = searchAll(query);
  if (!searchTerms(query).length) {
    box.replaceChildren(el("p", { class: "muted small", text: "Søk i kjøp, varer fra kvitteringer, butikker, poster og beløp. For eksempel «vinterdekk», «Elkjøp» eller «149»." }));
    return;
  }
  if (!purchases.length && !items.length) {
    box.replaceChildren(el("p", { class: "muted", text: `Fant ingenting om «${query.trim()}».` }));
    return;
  }
  const parts = [];
  if (items.length) {
    parts.push(el("h3", { class: "search-head", text: items.length === 1 ? "Post" : `Poster (${items.length})` }));
    parts.push(...items.slice(0, 20).map((it) => el("button", {
      type: "button", class: `search-row ${itemClass(it)}`,
      onclick: () => { document.getElementById("searchDialog").close(); openItemDialog(it); },
    },
    el("span", { class: "search-main" },
      el("span", { class: "search-title", text: it.name }),
      el("span", { class: "muted small", text: [it.category, it.subcategory, freqLabel(it), it.end_ym ? "oppsagt" : ""].filter(Boolean).join(" · ") })),
    el("span", { class: "search-amount", text: it.currency ? `${fxText(it.currency, it.amount)} · ≈ ${kr(amountAt(it, todayYm()))}` : kr(it.amount) }))));
  }
  if (purchases.length) {
    const years = new Set(purchases.map((h) => h.p.date.slice(0, 4)));
    parts.push(el("h3", { class: "search-head" },
      `${purchases.length} kjøp`,
      el("span", { class: "search-total", text: `${kr(total)}${years.size > 1 ? ` · ${[...years].sort().join("–").replace(/–.*–/, "–")}` : ""}` })));
    let lastYear = null;
    for (const h of purchases.slice(0, SEARCH_LIMIT)) {
      const year = h.p.date.slice(0, 4);
      if (years.size > 1 && year !== lastYear) {
        lastYear = year;
        const yearHits = purchases.filter((x) => x.p.date.startsWith(year));
        parts.push(el("div", { class: "search-year" }, el("span", { text: year }), el("span", { text: `${yearHits.length} kjøp` })));
      }
      const sub = h.hitLines.length
        ? h.hitLines.slice(0, 3).map((l) => `${l.text}${l.amount != null ? ` ${kr(l.amount)}` : ""}`).join(", ") + (h.hitLines.length > 3 ? " …" : "")
        : h.lines.length ? `${h.lines.length} ${h.lines.length === 1 ? "vare" : "varer"}` : "";
      parts.push(el("button", {
        type: "button", class: "search-row",
        onclick: () => { document.getElementById("searchDialog").close(); openPurchaseDialog(h.p.receipt_id); },
      },
      el("span", { class: "search-date", text: searchDate(h.p.date) }),
      el("span", { class: "search-main" },
        el("span", { class: "search-title", text: cardText(h.p.store) || h.item.name }),
        el("span", { class: "muted small", text: [h.p.store ? h.item.name : "", sub, h.p.source === "bank" ? "fra banken" : ""].filter(Boolean).join(" · ") })),
      el("span", { class: "search-amount", text: kr(h.p.amount) })));
    }
    if (purchases.length > SEARCH_LIMIT) parts.push(el("p", { class: "muted small", text: `Viser de ${SEARCH_LIMIT} nyeste. Skriv mer for å snevre inn.` }));
  }
  box.replaceChildren(...parts);
}

let searchTimer = null;
function openSearch() {
  const dialog = document.getElementById("searchDialog");
  const input = document.getElementById("searchInput");
  renderSearch();
  dialog.showModal();
  input.focus();
  input.select();
}

function initSearch() {
  for (const id of ["searchBtn", "itemsSearchBtn"]) document.getElementById(id)?.addEventListener("click", openSearch);
  document.getElementById("searchInput").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderSearch, 120);
  });
  // Ctrl-K (or Cmd-K) anywhere opens the search
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
      e.preventDefault();
      openSearch();
    }
  });
  document.getElementById("closeSearchBtn").addEventListener("click", () => document.getElementById("searchDialog").close());
}
