// Bills in foreign currency: an item can be priced in USD, EUR … (items.currency).
// Its amount and price changes are in that currency, and amountAt() turns them
// into kroner with today's rate from Norges Bank plus the bank's markup.
// Receipts in another currency use the rate on the day of purchase.

const FX_CURRENCIES = {
  USD: { symbol: "$", name: "amerikanske dollar" },
  EUR: { symbol: "€", name: "euro" },
  GBP: { symbol: "£", name: "britiske pund" },
  SEK: { symbol: "SEK ", name: "svenske kroner" },
  DKK: { symbol: "DKK ", name: "danske kroner" },
};
// Used only until the first rates have been fetched (the amount then shows «≈»)
const FX_FALLBACK = { USD: 10, EUR: 11, GBP: 13, SEK: 1, DKK: 1.5 };
const FX_URL = "https://data.norges-bank.no/api/data/EXR/B.{cur}.NOK.SP?format=sdmx-json";
const FX_MAX_AGE = 20 * 3600e3; // fetch at most about once a day
const FX_MARKUP_DEFAULT = 1.5; // % the bank adds on card payments in foreign currency
// A bank charge this close to the price (after converting back) is the rate moving, not a new price
const FX_TOLERANCE = 0.06;

// A price read back from kroner: whole units when close (25.02 → 25), else cents
function roundFx(x) {
  return Math.abs(x - Math.round(x)) < 0.15 ? Math.round(x) : Math.round(x * 100) / 100;
}

function fxMarkup() {
  const v = Store.setting("fx_markup");
  return typeof v === "number" && v >= 0 ? v : FX_MARKUP_DEFAULT;
}

// The stored rate for one unit of the currency: { rate, date } or null
function fxRateInfo(cur) {
  return Store.setting("fx")?.rates?.[cur] || null;
}
function fxRate(cur) {
  return fxRateInfo(cur)?.rate || FX_FALLBACK[cur] || null;
}
function fxKnown(cur) {
  return !!fxRateInfo(cur);
}

// Kroner for an amount in the item's currency (with the markup)
function toNok(currency, foreign, rate = fxRate(currency)) {
  if (!currency || !rate) return Math.round(foreign);
  return Math.round(foreign * rate * (1 + fxMarkup() / 100));
}
// Back from kroner to the currency, e.g. what a bank charge was in dollars
function fromNok(currency, nok, rate = fxRate(currency)) {
  return nok / (rate * (1 + fxMarkup() / 100));
}

const fxNumber = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 2 });
function fxText(currency, amount) {
  const sym = FX_CURRENCIES[currency]?.symbol ?? `${currency} `;
  return `${sym}${fxNumber.format(amount)}`;
}
// For an item: «$20 · kurs 9,89 (7. des.)»
function fxItemNote(item, foreign = item.amount) {
  const info = fxRateInfo(item.currency);
  const rate = info ? `kurs ${fxNumber.format(info.rate)} (${shortDateFx(info.date)})` : "kurs ikke hentet ennå";
  return `${fxText(item.currency, foreign)} · ${rate}`;
}
function shortDateFx(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${d}. ${MONTH_NAMES[m - 1].slice(0, 3)}.`;
}

// Norges Bank's SDMX-JSON: { USD: { rate, date } }, one unit each (SEK/DKK come per 100)
function parseNorgesBank(json) {
  const data = json.data;
  const dims = data.structure.dimensions;
  const curs = dims.series.find((d) => d.id === "BASE_CUR").values.map((v) => v.id);
  const dates = dims.observation[0].values.map((v) => v.id);
  const attrs = data.structure.attributes.series;
  const multAt = attrs.findIndex((a) => a.id === "UNIT_MULT");
  const out = {};
  for (const [key, s] of Object.entries(data.dataSets[0].series)) {
    const cur = curs[Number(key.split(":")[1])];
    const obs = Object.entries(s.observations).sort((a, b) => Number(a[0]) - Number(b[0])).at(-1);
    if (!obs) continue;
    const mult = multAt >= 0 ? Number(attrs[multAt].values[s.attributes[multAt]]?.id || 0) : 0;
    out[cur] = { rate: Number(obs[1][0]) / 10 ** mult, date: dates[Number(obs[0])] };
  }
  return out;
}

let fxFetching = null;
// Today's rates, when there are items in a foreign currency and the stored ones are old
async function refreshRates(force = false) {
  const used = [...new Set(Store.items().map((it) => it.currency).filter(Boolean))];
  if (!used.length && !force) return;
  const stored = Store.setting("fx");
  if (!force && stored?.fetched && Date.now() - stored.fetched < FX_MAX_AGE
    && used.every((c) => stored.rates?.[c])) return;
  if (fxFetching) return fxFetching;
  fxFetching = (async () => {
    try {
      const all = Object.keys(FX_CURRENCIES).join("+");
      const res = await fetch(`${FX_URL.replace("{cur}", all)}&lastNObservations=1`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rates = parseNorgesBank(await res.json());
      if (!Object.keys(rates).length) return;
      Store.setSetting("fx", { rates: { ...(stored?.rates || {}), ...rates }, fetched: Date.now() });
      render();
    } catch (e) {
      console.warn("Exchange rates not fetched:", e.message); // offline: the last rates are used
    } finally {
      fxFetching = null;
    }
  })();
  return fxFetching;
}

// The rate on a given day (receipts): the last published on or before it
const fxDayCache = new Map();
async function rateOn(cur, date) {
  const key = `${cur}|${date}`;
  if (fxDayCache.has(key)) return fxDayCache.get(key);
  const d = new Date(`${date}T12:00:00`);
  const from = new Date(d.getTime() - 8 * 86400e3).toISOString().slice(0, 10);
  try {
    const res = await fetch(`${FX_URL.replace("{cur}", cur)}&startPeriod=${from}&endPeriod=${date}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const r = parseNorgesBank(await res.json())[cur];
    if (r) { fxDayCache.set(key, r); return r; }
  } catch (e) {
    console.warn("Rate for the day not fetched:", e.message);
  }
  return null;
}

function renderFxSettings() {
  const box = document.getElementById("fxBox");
  if (!box) return;
  const card = document.getElementById("fxCard");
  const used = [...new Set(Store.items().map((it) => it.currency).filter(Boolean))];
  card.hidden = !featureOn("fx") && !used.length;
  const stored = Store.setting("fx");
  const shown = Object.keys(FX_CURRENCIES).filter((c) => stored?.rates?.[c]);
  box.replaceChildren(
    shown.length
      ? el("div", { class: "fx-rates" }, ...shown.map((c) => el("span", {},
        el("strong", { text: c }), ` ${fxNumber.format(stored.rates[c].rate)} kr`)))
      : el("p", { class: "muted small", text: "Kursene hentes når en post har valuta." }),
    stored?.fetched ? el("p", { class: "muted small", text: `Fra Norges Bank, publisert ${shortDateFx(Object.values(stored.rates)[0].date)}` }) : null,
    el("div", { class: "field fx-markup" },
      el("label", { for: "fxMarkup", text: "Bankens valutapåslag, %" }),
      el("input", { id: "fxMarkup", type: "text", inputmode: "decimal", value: String(fxMarkup()).replace(".", ","),
        onchange: (e) => {
          const v = Number(e.target.value.replace(",", ".").replace("%", "").trim());
          if (!Number.isFinite(v) || v < 0 || v > 10) { e.target.value = String(fxMarkup()).replace(".", ","); return; }
          Store.setSetting("fx_markup", v, "Endret valutapåslag");
          render();
        } })),
    el("p", { class: "muted small", text: "Kortbetalinger i utenlandsk valuta koster litt mer enn kursen. Står ofte i prislista til banken, typisk 1–2 %." }));
}

function initFx() {
  refreshRates();
  // An installed app can stay open for days
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshRates(); });
}
