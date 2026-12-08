// Trend per category: what each expense category has cost month by month the
// last 12 months, its average, and whether it is going up or down.
// A card on Oversikt; follows the person filter. Feature key "trends".

const TREND_MONTHS = 12;
let trendOpen = null; // the category shown large

// -> { months: [ym], full: [bool], cats: [{ name, values, avg, change, items: [{ name, avg }] }] }
function trendData() {
  const now = todayYm();
  const months = Array.from({ length: TREND_MONTHS }, (_, i) => shiftYm(now, i - TREND_MONTHS + 1))
    .filter((ym) => !beforeStart(ym));
  const items = filteredItems().filter((it) => it.kind === "expense");
  const cats = new Map(); // name -> { values, items: Map(name -> values) }
  for (const [mi, ym] of months.entries()) {
    const acts = Store.actualsFor(ym);
    for (const it of items) {
      if (!activeIn(it, ym)) continue;
      const v = actualOf(it, acts, ym) ?? 0;
      if (!v) continue;
      const name = it.category || NO_CATEGORY;
      if (!cats.has(name)) cats.set(name, { values: months.map(() => 0), items: new Map() });
      const c = cats.get(name);
      c.values[mi] += v;
      if (!c.items.has(it.name)) c.items.set(it.name, months.map(() => 0));
      c.items.get(it.name)[mi] += v;
    }
  }
  // The month we are in is not over: shown, but left out of averages and the trend
  const full = months.map((ym) => ym !== now);
  const avgOf = (values) => {
    const done = values.filter((_, i) => full[i]);
    return done.length ? Math.round(done.reduce((s, v) => s + v, 0) / done.length) : 0;
  };
  // Change: the last three full months against the full months before them
  const changeOf = (values) => {
    const done = values.filter((_, i) => full[i]);
    if (done.length < 6) return null;
    const recent = done.slice(-3), before = done.slice(0, -3);
    const a = recent.reduce((s, v) => s + v, 0) / recent.length;
    const b = before.reduce((s, v) => s + v, 0) / before.length;
    return b > 0 ? (a - b) / b : null;
  };
  return {
    months, full,
    cats: [...cats].map(([name, c]) => ({
      name, values: c.values, avg: avgOf(c.values), change: changeOf(c.values),
      items: [...c.items].map(([n, v]) => ({ name: n, avg: avgOf(v), values: v }))
        .sort((x, y) => y.avg - x.avg),
    })).filter((c) => c.avg > 0 || c.values.some(Boolean)).sort((x, y) => y.avg - x.avg),
  };
}

// ↑ 14 % (red: costs more), ↓ 9 % (green), or «stabil» within ±10 %
function trendBadge(change) {
  if (change === null) return null;
  const pct = Math.round(change * 100);
  if (Math.abs(pct) < 10) return el("span", { class: "trend-badge flat", text: "stabil" });
  return el("span", { class: `trend-badge ${pct > 0 ? "up" : "down"}`, text: `${pct > 0 ? "↑" : "↓"} ${Math.abs(pct)} %`,
    title: "Siste tre måneder mot månedene før" });
}

function sparkline(values, full, color) {
  const W = 84, H = 26, max = Math.max(1, ...values);
  const slot = W / values.length, bw = Math.max(2, slot - 2);
  return svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "trend-spark", "aria-hidden": "true" },
    ...values.map((v, i) => {
      const h = Math.max(v ? 1.5 : 0, (H - 1) * v / max);
      return svg("rect", { x: i * slot + (slot - bw) / 2, y: H - h, width: bw, height: h, rx: 1,
        fill: color, opacity: full[i] ? 1 : 0.35 });
    }));
}

function trendChart(cat, months, full, color) {
  const W = 600, H = 190, top = 14, bottom = 22;
  const max = Math.max(1, ...cat.values, cat.avg);
  const slot = W / months.length, bw = Math.min(28, slot - 8);
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const readout = el("p", { class: "trend-readout muted small", text: "Trykk på en måned for beløpet." });
  const pick = (i) => {
    readout.textContent = `${monthTitle(months[i])}: ${kr(cat.values[i])}${full[i] ? "" : " så langt"}`;
  };
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "year-svg trend-svg", role: "img",
    "aria-label": `${cat.name} per måned, snitt ${kr(cat.avg)}` },
    svg("line", { x1: 0, x2: W, y1: y(0), y2: y(0), class: "axis" }),
    ...months.map((ym, i) => {
      const cx = slot * (i + 0.5), v = cat.values[i];
      const h = Math.max(0, y(0) - y(v)), r = Math.min(4, h, bw / 2), x = cx - bw / 2;
      const g = svg("g", { class: `month-col${full[i] ? "" : " planned"}` },
        svg("rect", { class: "hit", x: cx - slot / 2, y: 0, width: slot, height: H }),
        h ? svg("path", { fill: color, d: `M${x},${y(0)} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z` }) : null,
        svg("text", { x: cx, y: H - 6, class: "tick", "text-anchor": "middle" }, document.createTextNode(CSV_MONTHS[Number(ym.slice(5)) - 1])));
      g.addEventListener("click", () => pick(i));
      g.addEventListener("mouseenter", () => pick(i));
      return g;
    }),
    svg("line", { x1: 0, x2: W, y1: y(cat.avg), y2: y(cat.avg), class: "trend-avg" }),
    svg("text", { x: W, y: y(cat.avg) - 4, class: "tick", "text-anchor": "end" }, document.createTextNode(`snitt ${kr(cat.avg)}`)));
  const items = cat.items.length > 1 ? el("div", { class: "trend-items" },
    ...cat.items.slice(0, 8).map((it) => el("div", { class: "trend-item" },
      el("span", { text: it.name }), el("span", { class: "muted", text: `${kr(it.avg)}/mnd` })))) : null;
  const table = el("details", { class: "year-table" },
    el("summary", { text: "Vis som tabell" }),
    el("div", { class: "year-rows" }, ...months.map((ym, i) => el("div", { class: `trend-row-t${full[i] ? "" : " planned"}` },
      el("span", { text: `${monthTitle(ym)}${full[i] ? "" : " (så langt)"}` }), el("span", { text: kr(cat.values[i]) })))));
  return el("div", { class: "trend-detail" }, el("div", { class: "chart-wrap" }, chart), readout, items, table);
}

function renderTrends() {
  const card = document.getElementById("trendCard");
  if (!card) return;
  card.hidden = !featureOn("trends");
  if (card.hidden) return;
  const box = document.getElementById("trendBox");
  const { months, full, cats } = trendData();
  if (full.filter(Boolean).length < 2 || !cats.length) {
    box.replaceChildren(el("p", { class: "muted small", text: "Trenger minst to hele måneder med førte utgifter. Kom tilbake om litt." }));
    return;
  }
  const span = `${monthShort(months[0])} – ${monthShort(months[months.length - 1])}`;
  box.replaceChildren(
    el("p", { class: "muted small", text: `${span} · snitt per hele måned · pila sammenligner de siste tre månedene med månedene før. Den svake stolpen er måneden du er i.` }),
    ...cats.map((c) => {
      const color = categoryColor(c.name);
      const open = trendOpen === c.name;
      return el("div", { class: `trend-cat${open ? " open" : ""}` },
        el("button", { type: "button", class: "trend-row", "aria-expanded": String(open), "data-nav": `trend:${c.name}`,
          onclick: () => { trendOpen = open ? null : c.name; renderTrends(); } },
        el("span", { class: "trend-name" }, el("span", { class: "trend-dot", style: `background:${color}` }), c.name),
        sparkline(c.values, full, color),
        el("span", { class: "trend-avg-text", text: `${kr(c.avg)}` }),
        trendBadge(c.change) || el("span", { class: "trend-badge none" })),
        open ? trendChart(c, months, full, color) : null);
    }));
}
