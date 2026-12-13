// Net worth over time: what is on the savings accounts and what you own,
// less what you owe (loans.js). The app keeps one quiet snapshot per month
// (setting worth:<ym>, no undo step), so the curve fills in month by month.

// Now: { savings, assets, debt, net, missing (savings accounts without a balance) }
function worthNow() {
  const ym = todayYm();
  const accounts = savingsAccounts().filter((a) => !a.hidden);
  const known = accounts.map((a) => savingsFigures(a).now);
  const savings = known.filter((v) => v !== null).reduce((s, v) => s + v, 0);
  const assets = Store.assets().reduce((s, a) => s + a.value, 0);
  const debt = Store.loans().reduce((s, l) => s + loanFacts(l, ym).balance, 0);
  return { savings, assets, debt, net: savings + assets - debt, missing: known.filter((v) => v === null).length };
}

// This month's snapshot, written only when it changed
function keepWorthSnapshot(w) {
  if (!w.savings && !w.assets && !w.debt) return;
  const key = `worth:${todayYm()}`;
  const old = Store.setting(key);
  if (old && old.savings === w.savings && old.assets === w.assets && old.debt === w.debt) return;
  Store.setSetting(key, { savings: w.savings, assets: w.assets, debt: w.debt });
}

// [{ ym, savings, assets, debt, net }] for the last `months` months with a snapshot
function worthHistory(months = 24) {
  const from = shiftYm(todayYm(), -(months - 1));
  return Store.settingsWithPrefix("worth:").map(({ id, value }) => ({ ym: id.slice(6), ...value, net: value.savings + value.assets - value.debt }))
    .filter((x) => x.ym >= from);
}

function worthChart(history) {
  const W = 600, H = 180, top = 14, bottom = 22, left = 4, right = 8;
  // The scale follows the values (a change of 20 000 kr on 1 million shows), with some room
  const values = history.map((x) => x.net);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.15, Math.abs(max) * 0.02, 1000);
  const lo = min - pad;
  const hi = max + pad;
  // Months apart, not points apart: a gap in the snapshots shows as one
  const span = Math.max(1, monthDiff(history[0].ym, history.at(-1).ym));
  const step = (W - left - right) / span;
  const x = (i) => (history.length > 1 ? left + step * monthDiff(history[0].ym, history[i].ym) : W / 2);
  const y = (v) => top + (H - top - bottom) * (1 - (v - lo) / (hi - lo || 1));
  const tip = el("div", { class: "chart-tip", hidden: true });
  const show = (p, px) => {
    tip.replaceChildren(el("strong", { text: monthTitle(p.ym) }),
      el("div", { text: `Formue ${kr(p.net)}` }),
      el("div", { class: "muted", text: `Sparing ${kr(p.savings)} · eiendeler ${kr(p.assets)} · gjeld −${kr(p.debt)}` }));
    tip.hidden = false;
    const pct = (px / W) * 100;
    tip.style.left = pct < 50 ? `${pct}%` : "auto";
    tip.style.right = pct < 50 ? "auto" : `${100 - pct}%`;
  };
  const path = history.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.net)}`).join(" ");
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "year-svg worth-svg", role: "img", "aria-label": "Formue per måned" },
    svg("line", { x1: left, x2: W, y1: H - bottom, y2: H - bottom, class: "axis" }),
    lo < 0 && hi > 0 ? svg("line", { x1: left, x2: W, y1: y(0), y2: y(0), class: "grid" }) : null,
    svg("line", { x1: left, x2: W, y1: y(max), y2: y(max), class: "grid" }),
    svg("text", { x: W, y: y(max) - 4, class: "tick", "text-anchor": "end" }, document.createTextNode(kr(max))),
    max !== min ? svg("line", { x1: left, x2: W, y1: y(min), y2: y(min), class: "grid" }) : null,
    max !== min ? svg("text", { x: W, y: y(min) + 13, class: "tick", "text-anchor": "end" }, document.createTextNode(kr(min))) : null,
    history.length > 1 ? svg("path", { d: path, class: "worth-line" }) : null,
    ...history.map((p, i) => svg("g", { class: "worth-point" },
      svg("rect", { class: "hit", x: x(i) - 14, y: 0, width: 28, height: H }),
      svg("circle", { cx: x(i), cy: y(p.net), r: 4, class: "worth-dot" }))),
    // First and last month under the line
    svg("text", { x: x(0), y: H - 6, class: "tick", "text-anchor": history.length > 1 ? "start" : "middle" }, document.createTextNode(monthShort(history[0].ym))),
    history.length > 1 ? svg("text", { x: x(history.length - 1), y: H - 6, class: "tick", "text-anchor": "end" }, document.createTextNode(monthShort(history.at(-1).ym))) : null);
  chart.querySelectorAll(".worth-point").forEach((g, i) => {
    g.addEventListener("mouseenter", () => show(history[i], x(i)));
    g.addEventListener("click", () => show(history[i], x(i)));
    g.addEventListener("mouseleave", () => { tip.hidden = true; });
  });
  return el("div", { class: "chart-wrap" }, chart, tip);
}

let worthTableOpen = false;

function renderWorth() {
  const box = document.getElementById("worthBox");
  const w = worthNow();
  keepWorthSnapshot(w);
  const history = worthHistory();
  const ym = todayYm();
  // Change since last month and a year ago, from the snapshots
  const at = (m) => history.find((x) => x.ym === m);
  const change = (m, label) => {
    const p = at(m);
    if (!p) return null;
    const d = w.net - p.net;
    return el("span", { class: d >= 0 ? "good-text" : "bad-text", text: `${d >= 0 ? "+" : "−"}${kr(Math.abs(d))} ${label}` });
  };
  const changes = [change(shiftYm(ym, -1), "siden forrige måned"), change(shiftYm(ym, -12), "på et år")].filter(Boolean);
  const nameInput = (a) => el("input", { type: "text", class: "name name-edit", value: a.name, "aria-label": "Navn på eiendelen",
    onchange: (e) => { const name = e.target.value.trim(); if (name && name !== a.name) Store.saveAsset({ ...a, name }); render(); } });
  const valueInput = (a) => el("input", { type: "text", inputmode: "numeric", class: "asset-value", value: a.value.toLocaleString("nb-NO"), "aria-label": `Verdi på ${a.name}`,
    onchange: (e) => {
      const v = parseAmount(e.target.value);
      if (!(v >= 0)) { e.target.classList.add("invalid"); return; }
      Store.saveAsset({ ...a, value: v, value_date: isoDate(new Date()) }, `${a.name}: ${kr(v)}`);
      render();
    } });
  box.replaceChildren(...[
    el("div", { class: `payday-big ${w.net >= 0 ? "good" : "bad"}`, text: `${w.net < 0 ? "−" : ""}${kr(Math.abs(w.net))}` }),
    changes.length ? el("p", { class: "small worth-change" }, ...changes.flatMap((c, i) => (i ? [" · ", c] : [c]))) : null,
    el("div", { class: "worth-parts" },
      el("div", {}, el("span", { text: "Sparekontoer" }), el("strong", { text: kr(w.savings) })),
      el("div", {}, el("span", { text: "Eiendeler" }), el("strong", { text: kr(w.assets) })),
      el("div", {}, el("span", { text: "Gjeld" }), el("strong", { text: w.debt ? `−${kr(w.debt)}` : kr(0) }))),
    w.missing ? el("p", { class: "muted small", text: `${w.missing} ${w.missing === 1 ? "sparekonto mangler" : "sparekontoer mangler"} saldo og er ikke med. Skriv den inn under Sparekontoer.` }) : null,
    history.length ? worthChart(history) : null,
    history.length < 2 ? el("p", { class: "muted small", text: "Appen tar vare på formuen hver måned, så kurven fylles ut etter hvert." }) : null,
    history.length ? el("details", { class: "year-table", open: worthTableOpen || null, ontoggle: (e) => { worthTableOpen = e.target.open; } },
      el("summary", { text: "Vis som tabell" }),
      el("div", { class: "year-rows" },
        el("div", { class: "year-row head" }, el("span", { text: "Måned" }), el("span", { text: "Sparing + eiendeler" }), el("span", { text: "Gjeld" }), el("span", { text: "Formue" })),
        ...[...history].reverse().map((p) => el("div", { class: "year-row" },
          el("span", { text: monthShort(p.ym) }), el("span", { text: kr(p.savings + p.assets) }), el("span", { text: p.debt ? `−${kr(p.debt)}` : "–" }),
          el("span", { class: p.net >= 0 ? "good-text" : "bad-text", text: kr(p.net) }))))) : null,
    el("h3", { class: "settings-sub", text: "Eiendeler" }),
    el("p", { class: "muted small", text: "Bolig, bil, aksjer og fond – det du tror de er verdt. Oppdater verdien når du vil." }),
    ...Store.assets().map((a) => el("div", { class: "account-row asset-row", "data-nav": `asset:${a.id}` },
      nameInput(a), valueInput(a), el("span", { class: "muted small", text: "kr" }),
      el("button", { type: "button", class: "icon-btn", "aria-label": `Fjern ${a.name}`, text: "×",
        onclick: () => { Store.deleteAsset(a.id); showToast(`Fjernet «${a.name}»`, () => undoSteps(1)); render(); } }))),
    el("form", { class: "account-add", onsubmit: (e) => {
      e.preventDefault();
      const name = e.target.elements.assetName.value.trim();
      const value = parseAmount(e.target.elements.assetValue.value);
      if (!name || !(value >= 0)) return;
      Store.saveAsset({ name, value, value_date: isoDate(new Date()), sort: Store.assets().length });
      render();
    } },
      el("input", { type: "text", name: "assetName", placeholder: "F.eks. Bolig", autocomplete: "off", "aria-label": "Eiendel" }),
      el("input", { type: "text", name: "assetValue", inputmode: "numeric", placeholder: "Verdi i kr", autocomplete: "off", "aria-label": "Verdi" }),
      el("button", { type: "submit", class: "btn-primary", text: "Legg til" })),
  ].filter(Boolean));
}
