// Receipts: a photo or a screenshot of a receipt is read by Claude Haiku 5.5
// and turned into a purchase, split per budget item, in the purchase sheet.
// The API key stays on this device (localStorage) and is never synced.

const RECEIPT_MODEL = "claude-haiku-5-5";
const API_KEY_STORAGE = "draupnir-anthropic-key";

function receiptApiKey() {
  try { return localStorage.getItem(API_KEY_STORAGE) || ""; } catch { return ""; }
}
function setReceiptApiKey(key) {
  if (key) localStorage.setItem(API_KEY_STORAGE, key);
  else localStorage.removeItem(API_KEY_STORAGE);
}

// The SDK is a single vendored ES module, loaded the first time it is needed
let sdkPromise = null;
function loadSdk() {
  sdkPromise ||= import("../vendor/anthropic-sdk.mjs").then((m) => m.default)
    .catch((e) => { sdkPromise = null; throw e; });
  return sdkPromise;
}
async function receiptClient() {
  const Anthropic = await loadSdk();
  return { Anthropic, client: new Anthropic({ apiKey: receiptApiKey(), dangerouslyAllowBrowser: true, timeout: 60e3 }) };
}

// ---- Image preparation ----

const IMAGE_WIDTH = 1100;
const MAX_TILES = 4;

const canvasJpeg = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
const blobBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1]);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

// Scale to at most 1100 px wide. A tall screenshot (a digital receipt) is cut
// into up to four overlapping tiles, so the text stays large enough to read.
// Returns { full: Blob, tiles: [base64 JPEG] }
async function prepareReceiptImage(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, IMAGE_WIDTH / bitmap.width);
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const draw = (sy, sh) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = Math.round(sh * scale);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; // transparent screenshots become white, not black
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bitmap, 0, sy, bitmap.width, sh, 0, 0, c.width, c.height);
    return canvasJpeg(c);
  };
  const full = await draw(0, bitmap.height);
  let tiles = [full];
  if (h / w > 2.5) {
    const count = Math.min(MAX_TILES, Math.ceil(h / (w * 1.8)));
    const overlap = bitmap.height * 0.04;
    const step = bitmap.height / count;
    tiles = await Promise.all(Array.from({ length: count }, (_, i) => {
      const sy = Math.max(0, i * step - overlap);
      const end = Math.min(bitmap.height, (i + 1) * step + overlap);
      return draw(sy, end - sy);
    }));
  }
  bitmap.close?.();
  return { full, tiles: await Promise.all(tiles.map(blobBase64)) };
}

// E-mailed and downloaded receipts are often PDFs: Claude reads those as they are
const isPdf = (file) => !!file && (file.type === "application/pdf" || /\.pdf$/i.test(file.name || ""));
const isPdfPath = (path) => /\.pdf$/i.test(path || "");

// ---- Asking Claude ----

// Kinds of goods worth seeing on their own: sweets and other treats. A line
// without a tag is ordinary shopping. Stored on each receipt line.
const LINE_TAGS = {
  godteri: "Godteri",
  snacks: "Snacks",
  brus: "Brus og energidrikk",
  alkohol: "Alkohol",
  tobakk: "Snus og tobakk",
  ferdigmat: "Ferdigmat og takeaway",
};

const LINE_TAG_PROMPT = [
  "- tag: hva slags vare det er, hvis den er en av disse (ellers tom streng):",
  "  godteri (sjokolade, smågodt, lakris, tyggegummi, kjeks og kaker til kos),",
  "  snacks (chips, nøtter, popcorn, dip), brus (brus, energidrikk, iste, saft på boks),",
  "  alkohol (øl, cider, vin, rusbrus), tobakk (snus, sigaretter, tobakk),",
  "  ferdigmat (ferdigretter, frossenpizza, pølse/kioskmat, takeaway). Vanlige matvarer og husholdningsvarer får tom streng.",
];

// Items are named p1, p2 … in the request: short, and no ids leave the device
function receiptSchema(keys) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["is_receipt", "kind", "store", "date", "charge_date", "currency", "total", "lines", "card"],
    properties: {
      is_receipt: { type: "boolean" },
      kind: { type: "string", enum: ["handel", "abonnement", "regning", "annet"] },
      card: { type: "string" },
      store: { type: "string" },
      date: { type: "string" },
      charge_date: { type: "string" },
      currency: { type: "string", enum: ["NOK", "USD", "EUR", "GBP", "SEK", "DKK"] },
      total: { type: "number" },
      lines: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["text", "amount", "item", "new_item", "tag"],
          properties: {
            text: { type: "string" },
            amount: { type: "number" },
            item: { type: "string", enum: [...keys, ""] },
            tag: { type: "string", enum: [...Object.keys(LINE_TAGS), ""] },
            new_item: {
              type: "object", additionalProperties: false, required: ["name", "category"],
              properties: { name: { type: "string" }, category: { type: "string" } },
            },
          },
        },
      },
    },
  };
}

function receiptPrompt(items, keyOf) {
  const everyday = new Set(purchaseItems().map((it) => it.id));
  const lines = items.map((it) => `${keyOf.get(it.id)}: ${it.name}${it.category ? ` (${it.category})` : ""} – ${everyday.has(it.id) ? "forbruk" : "regning/abonnement"}`);
  const learned = Store.importRules().filter((r) => r.id.startsWith("vare:") && keyOf.has(r.item_id))
    .slice(-40).map((r) => `"${r.id.slice(5)}" → ${keyOf.get(r.item_id)}`);
  return [
    "Du leser kvitteringer fra norske butikker for et husholdningsbudsjett.",
    "Les kvitteringen i bildet (flere bilder er deler av samme lange kvittering, med litt overlapp – ikke tell en linje to ganger).",
    "",
    "Svar med:",
    "- is_receipt: false hvis bildet ikke er en kvittering eller et kjøp, ellers true.",
    "- kind: handel (vanlig handel i butikk: mat, husholdning, klær, bensin …), abonnement (strømmetjeneste,",
    "  programvare, app, medlemskap som trekkes jevnlig), regning (faktura, strøm, forsikring, telefon …) eller annet.",
    "- store: kort navn på butikken, f.eks. «Kiwi», «Rema 1000», «Clas Ohlson». Tom streng hvis ukjent.",
    "- date: kjøpsdatoen eller fakturadatoen som ÅÅÅÅ-MM-DD, eller tom streng hvis den ikke står.",
    "- charge_date: datoen pengene trekkes eller ble trukket fra kontoen, som ÅÅÅÅ-MM-DD: trekkdato, betalt dato,",
    "  forfallsdato på en faktura eller datoen kortet belastes. Tom streng hvis ingen slik dato står (vanlig butikkvittering).",
    "- currency: valutaen beløpene står i: NOK for norske kroner (også når det står kr eller ingenting), ellers USD, EUR, GBP, SEK eller DKK.",
    "- total: totalbeløpet som ble betalt, i valutaen på kvitteringen (ikke regn om).",
    "- lines: én linje per vare med varenavnet slik det står og beløpet for linjen (antall × pris), i samme valuta.",
    "  Rabatter og tilbud er egne linjer med negativt beløp. Pant er en linje. Ta ikke med mva-oppsummering,",
    "  betalingslinjer, vekslepenger eller bonus som ikke trekkes fra beløpet.",
    "- item: hvilken budsjettpost varen hører til. Velg ut fra hva VAREN er, ikke hvilken butikk den er kjøpt i:",
    "  i en dagligvarebutikk kan spylervæske høre til bil, oppvaskmiddel til husholdning og mat til matposten.",
    "  Mat og drikke går alltid på matposten, også godteri, snacks, brus, øl og cider fra butikken: de skilles med tag,",
    "  ikke med egen post. Et abonnement eller en regning hører til posten for nettopp den tjenesten.",
    "  Velg ikke en post bare fordi den finnes eller ligner litt (bompenger passer ikke for spylervæske):",
    "  passer ingen post, bruk tom streng.",
    "- new_item: når item er tom, et forslag til ny post for varen. Et budsjett har få, brede poster, så foreslå et",
    "  bredt område, aldri en vare eller et merke: name (kort, f.eks. «Husholdning», «Hjem og interiør», «Klær»,",
    "  «Bil – forbruk», «Kjæledyr», «Gaver og jul», «Helse og apotek», «Fritid og hobby»; for et abonnement navnet på",
    "  tjenesten, f.eks. «Momentum Dash») og category (f.eks. «Husholdning», «Bil», «Abonnement»).",
    "  Varer som hører under samme område får samme forslag. Drikke og mat foreslås aldri som egen post.",
    "  Når item er valgt: tomme strenger.",
    "- card: kortet det er betalt med slik det står (navn og/eller siste sifre, f.eks. «Regninger ··7580»), ellers tom streng.",
    ...LINE_TAG_PROMPT,
    "",
    "Budsjettposter:",
    ...lines,
    ...(learned.length ? ["", "Brukeren har tidligere valgt slik for disse varene:", ...learned] : []),
  ].join("\n");
}

class ReceiptError extends Error {
  constructor(message, retry = false) { super(message); this.retry = retry; }
}

// The SDK's typed errors as messages for the user
function asReceiptError(e, Anthropic) {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return new ReceiptError("API-nøkkelen ble avvist. Sjekk den under Oppsett → Lese kvitteringer.");
  }
  if (e instanceof Anthropic.RateLimitError) return new ReceiptError("For mange forespørsler akkurat nå. Prøv igjen om litt.", true);
  if (e instanceof Anthropic.APIConnectionError) return new ReceiptError("Fikk ikke kontakt med Claude. Er du på nett?", true);
  if (e instanceof Anthropic.BadRequestError) return new ReceiptError(`Claude kunne ikke ta imot forespørselen (${e.message}).`);
  if (e instanceof Anthropic.InternalServerError) return new ReceiptError("Claude er travel akkurat nå. Prøv igjen om litt.", true);
  if (e instanceof Anthropic.APIError) return new ReceiptError(`Claude svarte med en feil (${e.status ?? "ukjent"}). Prøv igjen.`, true);
  return e;
}

// ---- Tagging lines of receipts read before lines had tags ----
// Only the line texts are sent (no image), many at a time.

const TAG_BATCH = 250;

async function tagLineTexts(texts) {
  const { Anthropic, client } = await receiptClient();
  const out = new Map();
  for (let start = 0; start < texts.length; start += TAG_BATCH) {
    const batch = texts.slice(start, start + TAG_BATCH);
    let response;
    try {
      response = await client.messages.create({
        model: RECEIPT_MODEL,
        max_tokens: 8000,
        system: ["Du får varelinjer fra norske kvitteringer, nummerert.", "For hver linje, svar med nummeret og:", ...LINE_TAG_PROMPT].join("\n"),
        output_config: { effort: "low", format: { type: "json_schema", schema: {
          type: "object", additionalProperties: false, required: ["lines"],
          properties: { lines: { type: "array", items: { type: "object", additionalProperties: false, required: ["n", "tag"],
            properties: { n: { type: "integer" }, tag: { type: "string", enum: [...Object.keys(LINE_TAGS), ""] } } } } },
        } } },
        messages: [{ role: "user", content: batch.map((t, i) => `${i + 1}. ${t}`).join("\n") }],
      });
    } catch (e) {
      throw asReceiptError(e, Anthropic);
    }
    if (response.stop_reason === "refusal") throw new ReceiptError("Claude ville ikke merke varene.");
    if (response.stop_reason === "max_tokens") throw new ReceiptError("Svaret ble for langt. Prøv igjen.", true);
    let data;
    try { data = JSON.parse(response.content.find((b) => b.type === "text")?.text); } catch { throw new ReceiptError("Svaret fra Claude kunne ikke leses. Prøv igjen.", true); }
    for (const l of data.lines || []) {
      if (Number.isInteger(l.n) && l.n >= 1 && l.n <= batch.length) out.set(batch[l.n - 1], LINE_TAGS[l.tag] ? l.tag : "");
    }
  }
  return out;
}

// Everyday items first, then bills and subscriptions: Claude may pick any
function receiptItems() {
  const ranked = purchaseItemsRanked();
  const ids = new Set(ranked.map((it) => it.id));
  return [...ranked, ...monthlyExpenseItems().filter((it) => !ids.has(it.id))];
}

async function readReceipt(tiles, pdf = null) {
  const items = receiptItems();
  const keyOf = new Map(items.map((it, i) => [it.id, `p${i + 1}`]));
  const idOf = new Map(items.map((it, i) => [`p${i + 1}`, it.id]));
  const { Anthropic, client } = await receiptClient();
  let response;
  try {
    response = await client.messages.create({
      model: RECEIPT_MODEL,
      max_tokens: 8000,
      system: receiptPrompt(items, keyOf),
      output_config: { effort: "low", format: { type: "json_schema", schema: receiptSchema([...idOf.keys()]) } },
      messages: [{
        role: "user",
        content: [
          ...(pdf ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }]
            : tiles.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }))),
          { type: "text", text: "Les denne kvitteringen." },
        ],
      }],
    });
  } catch (e) {
    throw asReceiptError(e, Anthropic);
  }
  if (response.stop_reason === "refusal") throw new ReceiptError("Claude ville ikke lese dette bildet. Før kjøpet for hånd.");
  if (response.stop_reason === "max_tokens") throw new ReceiptError("Kvitteringen var for lang til å leses. Før kjøpet for hånd.");
  const text = response.content.find((b) => b.type === "text")?.text;
  let data;
  try { data = JSON.parse(text); } catch { throw new ReceiptError("Svaret fra Claude kunne ikke leses. Prøv igjen.", true); }
  if (!data.is_receipt) throw new ReceiptError("Fant ingen kvittering i bildet. Før kjøpet for hånd, eller prøv et nytt bilde.");
  return { ...data, lines: (data.lines || []).map((l) => ({ ...l, item: idOf.get(l.item) || "" })) };
}

// ---- From the answer to the purchase sheet ----

// Kroner with øre, for receipt lines
const round2 = (n) => Math.round(n * 100) / 100;

// A receipt in another currency: amounts into kroner with the rate on the day
// of purchase (and the bank's markup), the original amount kept in the line text.
// Changes data in place; returns { currency, total, rate, warning } or null
async function receiptInKroner(data) {
  const cur = data.currency;
  if (!cur || cur === "NOK" || !FX_CURRENCIES[cur]) return null;
  const date = receiptDate(data.date);
  const day = await rateOn(cur, date);
  const rate = day?.rate || fxRate(cur);
  const warning = day ? "" : `Fant ikke kursen for ${date}; brukte ${fxKnown(cur) ? "siste kjente kurs" : "en anslått kurs"}. Sjekk beløpet.`;
  const factor = rate * (1 + fxMarkup() / 100);
  const total = data.total;
  data.lines = data.lines.map((l) => (Number.isFinite(l.amount) && l.amount !== 0
    ? { ...l, text: `${l.text} (${fxText(cur, l.amount)})`, amount: l.amount * factor } : l));
  if (data.total > 0) data.total *= factor;
  return { currency: cur, total, rate, warning };
}

// Turn Claude's answer into parts, one per item; the parts add up to the total
function receiptParts(data) {
  const items = receiptItems();
  const valid = new Set(items.map((it) => it.id));
  const rules = new Map(Store.importRules().filter((r) => r.id.startsWith("vare:")).map((r) => [r.id.slice(5), r.item_id]));
  const tagRules = learnedTagRules();
  // No guessing: a line Claude found no item for stays without one, grouped
  // by the new item suggested for it, until the user picks or creates one
  const suggestKey = (s) => (s?.name?.trim() ? `new:${s.name.trim().toLowerCase()}` : "new:");

  const lines = data.lines.filter((l) => l.text && Number.isFinite(l.amount) && l.amount !== 0)
    .map((l) => {
      // What the user chose before beats what the model guessed
      const learned = rules.get(lineKey(l.text));
      const item = valid.has(learned) ? learned : valid.has(l.item) ? l.item : suggestKey(l.new_item);
      const tag = tagRules.has(lineKey(l.text)) ? tagRules.get(lineKey(l.text)) : (LINE_TAGS[l.tag] ? l.tag : "");
      const suggest = item.startsWith("new:") && l.new_item?.name?.trim()
        ? { name: l.new_item.name.trim(), category: (l.new_item.category || "").trim() } : null;
      return { text: l.text.trim(), amount: round2(l.amount), item, tag, suggest };
    });
  const lineSum = round2(lines.reduce((s, l) => s + l.amount, 0));
  const total = data.total > 0 ? round2(data.total) : lineSum;
  let warning = "";
  if (lines.length && Math.abs(total - lineSum) >= 1) {
    const biggest = biggestItem(lines);
    lines.push({ text: "Differanse (ikke lest)", amount: round2(total - lineSum), item: biggest, tag: "" });
    warning = `Varene summerte til ${kr(lineSum)}, men totalen er ${kr(total)}. Differansen er lagt på ${biggest.startsWith("new:") ? "den største delen" : Store.itemName(biggest)}. Sjekk gjerne.`;
  }
  if (!lines.length) lines.push({ text: data.store || "Kjøp", amount: total, item: learnedStoreItem(data.store) || "new:", tag: "" });

  // A discount alone on an item must not leave it negative: merge it into the biggest
  const byItem = new Map();
  for (const l of lines) byItem.set(l.item, [...(byItem.get(l.item) || []), l]);
  for (const [item, ls] of byItem) {
    if (byItem.size > 1 && ls.reduce((s, l) => s + l.amount, 0) <= 0) {
      byItem.delete(item);
      const to = biggestItem([...byItem.values()].flat());
      byItem.set(to, [...byItem.get(to), ...ls.map((l) => ({ ...l, item: to }))]);
    }
  }
  const parts = [...byItem].map(([key, ls]) => ({
    item_id: key.startsWith("new:") ? "" : key,
    suggest: key.startsWith("new:") ? ls.find((l) => l.suggest)?.suggest || null : null,
    unassigned: key.startsWith("new:"),
    lines: ls.map(({ text, amount, tag }) => ({ text, amount, tag })),
    amount: Math.round(ls.reduce((s, l) => s + l.amount, 0)) }))
    .sort((a, b) => b.amount - a.amount);
  // Whole kroner per part; the rounding difference goes on the biggest part
  parts[0].amount += Math.round(total) - parts.reduce((s, p) => s + p.amount, 0);
  return { parts, total: Math.round(total), warning };
}

function biggestItem(lines) {
  const sums = new Map();
  for (const l of lines) sums.set(l.item, (sums.get(l.item) || 0) + l.amount);
  return [...sums].sort((a, b) => b[1] - a[1])[0][0];
}

// A date on the receipt is used when it is plausible: not in the future, not
// more than 60 days old
function receiptDate(text) {
  const today = isoDate(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text || "") || Number.isNaN(Date.parse(text))) return today;
  return text > today || text < addDays(today, -60) ? today : text;
}

// The date the money is drawn (an invoice's due date, a subscription's
// charge date): up to 45 days ahead, so a bill due next month lands there
function chargeDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text || "") || Number.isNaN(Date.parse(text))) return null;
  const today = isoDate(new Date());
  return text > addDays(today, 45) || text < addDays(today, -60) ? null : text;
}

// ---- The flow ----

let receiptRun = 0; // a newer photo cancels an older reading
let lastPhotoUrl = null;

// queueId: the image came from the receipt queue, and leaves it when saved
async function startReceipt(file, queueId = null) {
  if (!file) return;
  const run = ++receiptRun;
  if (lastPhotoUrl) URL.revokeObjectURL(lastPhotoUrl);
  const photoUrl = lastPhotoUrl = URL.createObjectURL(file);
  openPurchaseDialog(null, { purchase: { source: "receipt", photoUrl, queueId, status: receiptApiKey() ? "reading" : "nokey" } });
  const current = purchase;
  current.photoFile = file;
  current.isPdf = isPdf(file);
  try {
    if (current.isPdf) {
      current.photoBlob = file.type === "application/pdf" ? file : new Blob([file], { type: "application/pdf" });
      if (!receiptApiKey()) return;
      current.pdf = await blobBase64(current.photoBlob);
      current.tiles = [];
      await readIntoPurchase(current, run);
      return;
    }
    const image = await prepareReceiptImage(file);
    current.photoBlob = image.full;
    if (!receiptApiKey()) return;
    current.tiles = image.tiles;
    await readIntoPurchase(current, run);
  } catch (e) {
    if (run !== receiptRun || purchase !== current) return;
    current.status = "error";
    current.error = e instanceof ReceiptError ? e.message : "Bildet kunne ikke leses. Før kjøpet for hånd.";
    current.retry = e instanceof ReceiptError && e.retry && !!current.tiles;
    if (!(e instanceof ReceiptError)) console.warn("receipt", e);
    renderPurchaseDialog();
  }
}

async function readIntoPurchase(current, run) {
  current.status = "reading";
  current.error = "";
  if (purchase === current) renderPurchaseDialog();
  const data = await readReceipt(current.tiles, current.pdf);
  // The sheet was closed, or another photo was taken, while Claude read
  if (run !== receiptRun || purchase !== current) return;
  const fx = await receiptInKroner(data);
  if (run !== receiptRun || purchase !== current) return;
  const { parts, total, warning } = receiptParts(data);
  const card = matchCard(data.card);
  Object.assign(current, {
    status: "done", parts, warning, touchedItem: true,
    receiptKind: data.kind || "handel",
    ...(card && !current.payWith?.startsWith("adv:") ? { payWith: `card:${card.id}`, accountId: payWithAccount(`card:${card.id}`) } : {}),
    store: current.store || data.store || "",
    // When the money leaves the account counts, not the invoice date
    date: chargeDate(data.charge_date) || receiptDate(data.date),
    summary: [data.store, fx ? `${fxText(fx.currency, fx.total)} → ${kr(total)} (kurs ${fxNumber.format(fx.rate)} + ${String(fxMarkup()).replace(".", ",")} % påslag)` : kr(total)].filter(Boolean).join(" · "),
  });
  if (fx?.warning) current.warning = [warning, fx.warning].filter(Boolean).join(" ");
  renderPurchaseDialog();
  document.getElementById("pSave").focus();
}

// The card on the receipt («Regninger ··7580») against the cards set up:
// by name, or by the last digits if a card's name holds them
function matchCard(text) {
  const t = (text || "").toLowerCase();
  if (!t.trim()) return null;
  const digits = t.match(/(\d{4})\D*$/)?.[1];
  const byDigits = digits && Store.cards().find((c) => c.last4 === digits);
  if (byDigits) return byDigits;
  return Store.cards().find((c) => {
    const name = c.name.toLowerCase().trim();
    return (name && (t.includes(name) || name.includes(t.replace(/[·.\s\d]+$/, "").trim() || "\u0000"))) || (digits && name.includes(digits));
  }) || null;
}

// Called by renderPurchaseDialog: the photo and how the reading goes
function renderReceiptPhoto() {
  const box = document.getElementById("pPhoto");
  const p = purchase;
  box.hidden = !p.photoUrl && p.status !== "pick" && !p.image_path;
  purchaseDialog.classList.remove("reading");
  if (!p.photoUrl && p.image_path) {
    const date = `${Number(p.date.slice(8))}.${Number(p.date.slice(5, 7))}.${p.date.slice(0, 4)}`;
    box.replaceChildren(el("div", { class: "receipt-info" },
      el("span", { class: "receipt-status", text: `Kvittering lagret i Dropbox · kjøpt ${date}` }),
      p.status === "loaderror" ? el("span", { class: "receipt-status error", text: "Fikk ikke hentet bildet. Er Dropbox tilkoblet?" }) : null,
      el("button", { type: "button", class: "btn-ghost small-btn", disabled: p.status === "loading" || null,
        text: p.status === "loading" ? "Henter …" : "Vis kvittering", onclick: () => showStoredReceipt(p) })));
    return;
  }
  if (p.status === "pick") {
    // Opened from the home-screen shortcut: the camera needs a tap to start
    box.replaceChildren(el("div", { class: "receipt-pick" },
      el("button", { type: "button", class: "btn-primary", text: "Ta bilde av kvitteringen",
        onclick: () => document.getElementById("receiptCamera").click() }),
      el("button", { type: "button", class: "btn-ghost", text: "Fra bilder",
        onclick: () => document.getElementById("receiptGallery").click() })));
    return;
  }
  if (!p.photoUrl) { box.replaceChildren(); return; }
  const reading = p.status === "reading";
  const status = {
    reading: el("span", { class: "receipt-status reading", text: "Leser kvitteringen …" }),
    done: el("span", { class: "receipt-status done", text: `Lest: ${p.summary}` }),
    error: el("span", { class: "receipt-status error", text: p.error }),
    stored: el("span", { class: "receipt-status", text: "Kvittering fra Dropbox. Trykk på bildet for å se det i full størrelse." }),
    nokey: el("span", { class: "receipt-status warn", text: "Kvitteringen ble ikke lest: det mangler en API-nøkkel. Legg den inn under Oppsett → Lese kvitteringer, eller før kjøpet for hånd." }),
  }[p.status] || null;
  box.replaceChildren(
    el("a", { href: p.photoUrl, target: "_blank", rel: "noopener", class: "receipt-thumb", "aria-label": p.isPdf ? "Vis PDF-en" : "Vis bildet" },
      p.isPdf ? el("span", { class: "receipt-pdf", text: "PDF" }) : el("img", { src: p.photoUrl, alt: "Kvittering" })),
    el("div", { class: "receipt-info" }, status,
      p.status === "error" && p.retry ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Prøv igjen",
        onclick: () => readIntoPurchase(p, receiptRun).catch((e) => {
          if (purchase !== p) return;
          p.status = "error";
          p.error = e instanceof ReceiptError ? e.message : "Bildet kunne ikke leses. Før kjøpet for hånd.";
          renderPurchaseDialog();
        }) }) : null,
      p.status === "nokey" ? el("button", { type: "button", class: "btn-primary small-btn", text: "Legg inn nøkkel",
        onclick: goToReceiptKey }) : null,
      p.queueId && !p.editing ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Forkast bildet",
        onclick: () => discardQueued(p) }) : null));
  purchaseDialog.classList.toggle("reading", reading);
  document.getElementById("pSave").disabled = reading || purchase.parts.some((part) => !part.item_id);
}

// From the missing-key warning: close the sheet and go to the key field. A
// shared image stays in the queue and comes back once the key is in.
function goToReceiptKey() {
  document.getElementById("pCancel").click();
  setTab("settings");
  const input = document.getElementById("receiptKey");
  openSettingsCardOf(input);
  input.closest(".card")?.scrollIntoView({ block: "start" });
  input.focus();
}

// ---- The queue: shared images waiting to be read and approved ----

let receiptQueueCount = 0;

async function refreshReceiptQueue() {
  try {
    const n = await ReceiptQueue.count();
    if (n !== receiptQueueCount) {
      receiptQueueCount = n;
      if (currentTab === "overview") renderSoon();
    }
  } catch { /* IndexedDB unavailable: no queue */ }
  return receiptQueueCount;
}

async function openNextQueuedReceipt() {
  if (purchaseDialog.open) return;
  const [next] = await ReceiptQueue.all().catch(() => []);
  if (next) startReceipt(next.blob, next.id);
}

async function discardQueued(p) {
  await ReceiptQueue.remove(p.queueId).catch(() => {});
  purchase = null;
  purchaseDialog.close();
  await refreshReceiptQueue();
  if (receiptQueueCount) showToast(`${receiptQueueCount} ${receiptQueueCount === 1 ? "kvittering" : "kvitteringer"} venter fortsatt`);
}

// Called by savePurchase: the image of a big purchase goes to Dropbox, a
// queued image is done, and the next one in the queue is opened
async function afterPurchaseSaved(saved) {
  const total = purchaseTotalOf(saved);
  const image = saved.photoBlob || saved.photoFile;
  if (image && !saved.image_path && isConnected() && total >= receiptImageMin()) {
    await ReceiptUploads.put({ receiptId: saved.receiptId, blob: image, path: receiptImagePath(saved, total), added: Date.now() })
      .catch((e) => console.warn("receipt upload queue", e));
    uploadReceiptImages();
  }
  if (!saved.queueId) return;
  await ReceiptQueue.remove(saved.queueId).catch(() => {});
  if (await refreshReceiptQueue()) setTimeout(openNextQueuedReceipt, 400);
}

const purchaseTotalOf = (p) => p.parts.reduce((s, x) => s + (x.amount || 0), 0);

// ---- Receipt images in Dropbox ----

const DEFAULT_IMAGE_MIN = 1000;
function receiptImageMin() {
  const v = Store.setting("receiptImageMin");
  return Number.isFinite(v) ? v : DEFAULT_IMAGE_MIN;
}

// /kvitteringer/2026-11/2026-11-30-kiwi-566.jpg
function receiptImagePath(p, total) {
  const slug = (p.store || "kjop").toLowerCase().replace(/æ/g, "ae").replace(/ø/g, "o").replace(/å/g, "a")
    .normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "kjop";
  return `/kvitteringer/${p.date.slice(0, 7)}/${p.date}-${slug}-${total}.${p.isPdf ? "pdf" : "jpg"}`;
}

// Upload what is waiting. A failure leaves the image in the list for next time
let uploading = false;
async function uploadReceiptImages() {
  if (uploading || !isConnected() || !navigator.onLine) return;
  uploading = true;
  try {
    for (const u of await ReceiptUploads.all()) {
      const path = await activeRemote().putFile(u.path, u.blob, { autorename: true });
      Store.setReceiptImage(u.receiptId, path);
      await ReceiptUploads.remove(u.receiptId);
      scheduleSync();
    }
  } catch (e) {
    console.warn("receipt upload", e);
  } finally {
    uploading = false;
  }
}

// An existing purchase with a stored image: fetch it when asked
async function showStoredReceipt(p) {
  p.status = "loading";
  renderPurchaseDialog();
  try {
    const blob = await remoteFor(p.image_path).getFile(p.image_path);
    if (purchase !== p) return;
    if (lastPhotoUrl) URL.revokeObjectURL(lastPhotoUrl);
    p.isPdf = isPdfPath(p.image_path);
    p.photoUrl = lastPhotoUrl = URL.createObjectURL(p.isPdf ? new Blob([blob], { type: "application/pdf" }) : blob);
    p.status = "stored";
    renderPurchaseDialog(); // the thumbnail opens the full image
  } catch (e) {
    if (purchase !== p) return;
    p.status = "loaderror";
    renderPurchaseDialog();
  }
}

// The app opened from the share sheet (?kvittering=delt) or a home-screen
// shortcut (?kvittering=kamera / manuell)
function handleReceiptLaunch() {
  const params = new URLSearchParams(location.search);
  const how = params.get("kvittering");
  if (!how) return;
  params.delete("kvittering");
  history.replaceState(null, "", location.pathname + (params.size ? `?${params}` : "") + location.hash);
  if (how === "delt") openNextQueuedReceipt();
  else if (how === "kamera") openPurchaseDialog(null, { purchase: { status: "pick" } });
  else if (how === "manuell") openPurchaseDialog();
}

// ---- Settings ----

function renderReceiptSettings() {
  const has = !!receiptApiKey();
  document.getElementById("receiptKeyState").textContent = has
    ? "En nøkkel er lagret på denne enheten." : "Ingen nøkkel på denne enheten.";
  document.getElementById("receiptKeyRemove").hidden = !has;
  document.getElementById("receiptKeyTest").hidden = !has;
}

async function testReceiptKey() {
  const out = document.getElementById("receiptKeyResult");
  out.textContent = "Tester …";
  try {
    const { Anthropic, client } = await receiptClient();
    try {
      await client.models.retrieve(RECEIPT_MODEL);
      out.textContent = "Nøkkelen virker.";
    } catch (e) {
      out.textContent = e instanceof Anthropic.AuthenticationError ? "Nøkkelen ble avvist."
        : e instanceof Anthropic.APIConnectionError ? "Fikk ikke kontakt. Er du på nett?"
          : `Feil fra Claude (${e.status ?? e.message}).`;
    }
  } catch {
    out.textContent = "Kunne ikke laste klienten. Er du på nett?";
  }
}

function initReceipts() {
  const camera = document.getElementById("receiptCamera");
  const gallery = document.getElementById("receiptGallery");
  document.getElementById("fabCamera").addEventListener("click", () => camera.click());
  document.getElementById("fabGallery").addEventListener("click", () => gallery.click());
  for (const input of [camera, gallery]) {
    input.addEventListener("change", () => {
      const file = input.files[0];
      input.value = "";
      startReceipt(file);
    });
  }
  // A reading in progress is dropped with the sheet, and its photo freed
  purchaseDialog.addEventListener("close", () => {
    receiptRun++;
    purchaseDialog.classList.remove("reading");
  });

  document.getElementById("receiptKeyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("receiptKey");
    const key = input.value.trim();
    if (!key) return;
    setReceiptApiKey(key);
    input.value = "";
    renderReceiptSettings();
    testReceiptKey();
  });
  document.getElementById("receiptKeyTest").addEventListener("click", testReceiptKey);
  document.getElementById("receiptKeyRemove").addEventListener("click", () => {
    setReceiptApiKey("");
    document.getElementById("receiptKeyResult").textContent = "Nøkkelen er fjernet.";
    renderReceiptSettings();
  });
  renderReceiptSettings();
  refreshReceiptQueue();
  setTimeout(handleReceiptLaunch, 0); // after the first render
  window.addEventListener("online", uploadReceiptImages);
  setTimeout(uploadReceiptImages, 3000);

  const min = document.getElementById("receiptImageMin");
  min.value = String(receiptImageMin());
  min.addEventListener("change", () => {
    const v = parseAmount(min.value);
    if (Number.isNaN(v) || v === null || v < 0) { min.value = String(receiptImageMin()); return; }
    Store.setSetting("receiptImageMin", v);
    min.value = String(v);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshReceiptQueue(); });
}
