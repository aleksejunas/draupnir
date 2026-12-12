// Bills from invoices: a screenshot or a PDF of an invoice or a reminder
// (purring) is read by Claude (the same model and API key as receipts,
// receipt.js). Each invoice in it is stored (table invoices) and counts for
// its own month; the month's amount of the bill is the sum of its invoices.
// The same invoice read again (a reminder, the same file twice) is recognised.
// Account number and KID are shown to copy; a giro's KID is kept to recognise it.

// ---- Plain logic, no page or database (tested in tests/invoice.test.mjs) ----

const invoiceDigits = (s) => String(s ?? "").replace(/\D/g, "");
const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const INVOICE_UNSURE = 0.7; // confidence below this is marked

// Who is paid: the account number when there is one, else the name
function creditorKey(data) {
  const account = invoiceDigits(data.account_number);
  if (account.length === 11) return account;
  return String(data.sender || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// One line per invoice. A giro read without lines is one line.
// ym: the month it counts for, from the period, else the due date
function invoiceLines(data, today) {
  const raw = Array.isArray(data.line_items) && data.line_items.length ? data.line_items
    : [{ invoice_no: "", period_start: "", period_end: "", due: data.due, amount: data.amount }];
  return raw.filter((l) => Number.isFinite(l.amount) && Math.round(l.amount) > 0).map((l) => {
    const period_start = isIsoDate(l.period_start) ? l.period_start : null;
    const due = isIsoDate(l.due) ? l.due : null;
    return {
      invoice_no: String(l.invoice_no || "").replace(/\s+/g, "").toUpperCase() || null,
      period_start,
      period_end: isIsoDate(l.period_end) ? l.period_end : null,
      due,
      amount: Math.round(l.amount),
      ym: (period_start || due || today).slice(0, 7),
    };
  });
}

// The stored invoice a line is, if any: same creditor and invoice number;
// a giro's KID; or, when one of them has no number, the same period (or due
// date) and amount
function findInvoice(existing, creditor, line, kid) {
  const same = existing.filter((r) => r.creditor === creditor);
  if (line.invoice_no) {
    const r = same.find((x) => x.invoice_no === line.invoice_no);
    if (r) return r;
  }
  if (kid) {
    const r = same.find((x) => x.kid === kid && (!x.invoice_no || !line.invoice_no));
    if (r) return r;
  }
  return same.find((x) => (!x.invoice_no || !line.invoice_no) && x.amount === line.amount
    && (line.period_start ? x.period_start === line.period_start : !!line.due && x.due === line.due)) || null;
}

// A short, stable name for a document, to notice the same one read twice
function invoiceFingerprint(data, creditor, lines) {
  const text = [data.doc_type, creditor, invoiceDigits(data.kid), Math.round(data.amount),
    ...lines.map((l) => `${l.invoice_no || ""}/${l.period_start || l.due || ""}/${l.amount}`)].join("|");
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

// What reading a document would do.
// status: "new" (some invoices are new), "update" (all are known: a reminder
// for invoices already stored) or "duplicate" (this very document was read before)
function planInvoiceImport(data, existing, seen, today) {
  const creditor = creditorKey(data);
  const lines = invoiceLines(data, today);
  // A reminder's KID covers all its invoices: only a giro's KID names one
  const kid = data.doc_type !== "reminder" && lines.length === 1 ? invoiceDigits(data.kid) || null : null;
  const taken = new Set();
  const planned = lines.map((line) => {
    const match = findInvoice(existing.filter((r) => !taken.has(r.id)), creditor, line, kid);
    if (match) taken.add(match.id);
    const id = match?.id || (line.invoice_no ? `${creditor}:${line.invoice_no}` : kid ? `kid:${kid}` : `inv:${crypto.randomUUID()}`);
    return { ...line, kid, id, match };
  });
  const fingerprint = invoiceFingerprint(data, creditor, lines);
  const status = seen(fingerprint) ? "duplicate" : planned.length && planned.every((l) => l.match) ? "update" : "new";
  return { creditor, lines: planned, fingerprint, status, total: Math.round(data.amount) || planned.reduce((s, l) => s + l.amount, 0) };
}

// The rows to store. New lines go on itemId with the month and amount chosen
// (edits[i]); known ones keep theirs and get what they were missing
function invoiceRows(plan, itemId, edits = []) {
  return plan.lines.map((l, i) => {
    if (l.match) {
      const r = l.match;
      return { ...r, invoice_no: r.invoice_no || l.invoice_no, kid: r.kid || l.kid, period_start: r.period_start || l.period_start,
        period_end: r.period_end || l.period_end, due: r.due || l.due };
    }
    return { id: l.id, item_id: itemId, creditor: plan.creditor, invoice_no: l.invoice_no, kid: l.kid,
      period_start: l.period_start, period_end: l.period_end, due: l.due,
      ym: edits[i]?.ym || l.ym, amount: Number.isFinite(edits[i]?.amount) ? edits[i].amount : l.amount };
  });
}

// "item|ym" -> the sum of the invoices, after rows are stored
function invoiceSums(existing, rows) {
  const byId = new Map(existing.map((r) => [r.id, r]));
  for (const r of rows) byId.set(r.id, r);
  const sums = new Map();
  for (const r of byId.values()) sums.set(`${r.item_id}|${r.ym}`, (sums.get(`${r.item_id}|${r.ym}`) || 0) + r.amount);
  return sums;
}

// ---- Asking Claude ----

// Bills an invoice can go on: expenses not entered purchase by purchase,
// paid monthly, quarterly or yearly
function invoiceItems() {
  return Store.items().filter((it) => it.kind === "expense" && !it.interval_days && !it.once_date
    && itemMode(it) !== "spending" && !isHiddenPrivate(it) && !isArchived(it))
    .sort((a, b) => a.name.localeCompare(b.name, "nb"));
}

function invoiceSchema(keys) {
  const sure = { type: "number" };
  return {
    type: "object",
    additionalProperties: false,
    required: ["is_invoice", "doc_type", "sender", "amount", "currency", "due", "account_number", "kid", "line_items", "item", "name", "category", "confidence"],
    properties: {
      is_invoice: { type: "boolean" },
      doc_type: { type: "string", enum: ["invoice", "reminder"] },
      sender: { type: "string" },
      amount: { type: "number" },
      currency: { type: "string", enum: ["NOK", "USD", "EUR", "GBP", "SEK", "DKK"] },
      due: { type: "string" },
      account_number: { type: "string" },
      kid: { type: "string" },
      line_items: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["invoice_no", "period_start", "period_end", "due", "amount"],
          properties: {
            invoice_no: { type: "string" }, period_start: { type: "string" }, period_end: { type: "string" },
            due: { type: "string" }, amount: { type: "number" },
          },
        },
      },
      item: { type: "string", enum: [...keys, ""] },
      name: { type: "string" },
      category: { type: "string" },
      confidence: {
        type: "object", additionalProperties: false,
        required: ["amount", "due", "account_number", "kid", "item"],
        properties: { amount: sure, due: sure, account_number: sure, kid: sure, item: sure },
      },
    },
  };
}

function invoicePrompt(items, keyOf) {
  return [
    "Du leser fakturaer (regninger) og purringer for et norsk husholdningsbudsjett.",
    "",
    "Svar med:",
    "- is_invoice: false hvis dokumentet ikke er en faktura, en giro, en purring eller en betalingsoppfordring, ellers true.",
    "- doc_type: reminder for en purring eller betalingspåminnelse som gjelder én eller flere tidligere fakturaer, ellers invoice.",
    "- sender: hvem dokumentet er fra, kort (f.eks. «Fjordkraft», «Gjensidige», «Telenor»).",
    "- amount: totalbeløpet som skal betales, i valutaen på dokumentet.",
    "- currency: NOK for norske kroner (også når det står kr eller ingenting), ellers USD, EUR, GBP, SEK eller DKK.",
    "- due: forfallsdatoen for hele dokumentet som ÅÅÅÅ-MM-DD. Har en purring ingen egen forfallsdato,",
    "  bruk tom streng: ikke bruk forfallsdatoen til en av fakturaene den gjelder.",
    "- account_number: kontonummeret det skal betales til, bare sifre, ellers tom streng.",
    "- kid: KID-nummeret, bare sifre, ellers tom streng.",
    "- line_items: én linje per faktura dokumentet gjelder. En vanlig faktura eller giro er én linje.",
    "  En purring har én linje per faktura den lister opp. Per linje: invoice_no (fakturanummeret slik det står, tom streng",
    "  hvis det ikke står), period_start og period_end (perioden fakturaen gjelder som ÅÅÅÅ-MM-DD, tom streng hvis den ikke står),",
    "  due (fakturaens forfallsdato, tom streng hvis den ikke står) og amount. Purregebyr og renter er en egen linje uten fakturanummer.",
    "  Ikke finn på fakturanumre eller perioder, og ikke les dem ut av KID-nummeret.",
    "- item: hvilken budsjettpost dokumentet hører til, ut fra hva det gjelder (strøm, forsikring, fagforening …).",
    "  Velg ikke en post bare fordi den ligner litt: passer ingen, bruk tom streng.",
    "- name og category: når item er tom, et forslag til ny post (f.eks. «Strøm» / «Bolig», «Fagforening» / «Medlemskap»).",
    "  Når item er valgt: tomme strenger.",
    "- confidence: hvor sikker du er (0 til 1) på amount, due, account_number, kid og item. Er feltet tomt fordi det",
    "  ikke står i dokumentet, er du sikker (1). Lav verdi når teksten er utydelig, avkuttet eller kan leses på flere måter.",
    "",
    "Budsjettposter:",
    ...items.map((it) => `${keyOf.get(it.id)}: ${it.name}${it.category ? ` (${it.category})` : ""}`),
  ].join("\n");
}

// content: image tiles (base64 JPEG) or a PDF (base64)
async function readInvoice(tiles, pdf = null) {
  const items = invoiceItems();
  const keyOf = new Map(items.map((it, i) => [it.id, `p${i + 1}`]));
  const idOf = new Map(items.map((it, i) => [`p${i + 1}`, it.id]));
  const { Anthropic, client } = await receiptClient();
  let response;
  try {
    response = await client.messages.create({
      model: RECEIPT_MODEL,
      max_tokens: 4000,
      system: invoicePrompt(items, keyOf),
      output_config: { effort: "low", format: { type: "json_schema", schema: invoiceSchema([...idOf.keys()]) } },
      messages: [{
        role: "user",
        content: [
          ...(pdf ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }]
            : tiles.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }))),
          { type: "text", text: "Les dette dokumentet." },
        ],
      }],
    });
  } catch (e) {
    throw asReceiptError(e, Anthropic);
  }
  if (response.stop_reason === "refusal") throw new ReceiptError("Claude ville ikke lese denne fakturaen. Legg den inn for hånd.");
  if (response.stop_reason === "max_tokens") throw new ReceiptError("Svaret ble for langt. Prøv igjen.", true);
  let data;
  try { data = JSON.parse(response.content.find((b) => b.type === "text")?.text); } catch { throw new ReceiptError("Svaret fra Claude kunne ikke leses. Prøv igjen.", true); }
  if (!data.is_invoice) throw new ReceiptError("Fant ingen faktura i dokumentet. Legg regningen inn for hånd, eller prøv et annet bilde.");
  return { ...data, item: idOf.get(data.item) || "" };
}

// A foreign invoice in kroner, with the rate on the due date (or today)
async function invoiceInKroner(data) {
  if (!data.currency || data.currency === "NOK" || !FX_CURRENCIES[data.currency]) return data;
  const date = isIsoDate(data.due) && data.due <= isoToday() ? data.due : isoToday();
  const factor = ((await rateOn(data.currency, date))?.rate || fxRate(data.currency)) * (1 + fxMarkup() / 100);
  return { ...data, foreign: fxText(data.currency, data.amount), amount: data.amount * factor,
    line_items: (data.line_items || []).map((l) => ({ ...l, amount: l.amount * factor })) };
}

// ---- The dialog ----

const invoiceDialog = () => document.getElementById("invoiceDialog");
let invoiceRun = 0;
let invoicePreviewUrl = null;

async function startInvoice(file) {
  if (!file) return;
  const run = ++invoiceRun;
  const body = document.getElementById("invoiceBody");
  const setBody = (...nodes) => { if (run === invoiceRun) body.replaceChildren(...nodes); };
  document.getElementById("invoiceSaveBtn").hidden = true;
  if (invoicePreviewUrl) URL.revokeObjectURL(invoicePreviewUrl);
  invoicePreviewUrl = URL.createObjectURL(file);
  invoiceDialog().showModal();
  if (!receiptApiKey()) {
    setBody(el("p", { text: "Fakturaen leses av Claude, som kvitteringene. Legg inn API-nøkkelen under Oppsett → Lese kvitteringer først." }));
    return;
  }
  setBody(el("p", { class: "muted", text: "Claude leser fakturaen …" }));
  try {
    let data;
    if (isPdf(file)) data = await readInvoice([], await blobBase64(file));
    else data = await readInvoice((await prepareReceiptImage(file)).tiles);
    if (run !== invoiceRun) return;
    renderInvoice(await invoiceInKroner(data), { pdf: isPdf(file), url: invoicePreviewUrl });
  } catch (e) {
    if (!(e instanceof ReceiptError)) console.warn("invoice", e);
    setBody(el("p", { class: "invoice-error", text: e instanceof ReceiptError ? e.message : "Fakturaen kunne ikke leses. Legg regningen inn for hånd." }));
  }
}

// "søn. 20. sep. 2026"
const longDate = (iso) => `${shortDate(iso)} ${iso.slice(0, 4)}`;
// "september 2026"
const monthYear = (ym) => `${MONTH_NAMES[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;

// Readable groups, copied without spaces: 1234 56 78903, 30000 01838 16000 00002
function groupedDigits(value, isAccount) {
  if (isAccount && value.length === 11) return `${value.slice(0, 4)} ${value.slice(4, 6)} ${value.slice(6)}`;
  return value.replace(/(\d{5})(?=\d)/g, "$1 ");
}

// label | value | (button), and a note under the value when Claude was unsure
function invoiceField(label, value, { unsure = false, cls = "", button = null } = {}) {
  return el("div", { class: `invoice-row${unsure ? " is-unsure" : ""}` },
    el("span", { class: "muted", text: label }),
    el("span", { class: `invoice-value ${cls}` }, value),
    button || el("span"),
    unsure ? el("span", { class: "invoice-unsure", text: "Claude var usikker – sjekk mot fakturaen" }) : null);
}

function copyField(label, raw, unsure) {
  const value = invoiceDigits(raw);
  if (!value) return null;
  const btn = el("button", { type: "button", class: "btn-ghost", text: "Kopier" });
  btn.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(value); btn.textContent = "Kopiert"; } catch { btn.textContent = "Kunne ikke kopiere"; }
  });
  return invoiceField(label, groupedDigits(value, label === "Kontonummer"), { unsure, cls: "invoice-digits", button: btn });
}

function dueText(due, today) {
  return el("span", {}, longDate(due), due < today ? el("span", { class: "invoice-overdue", text: "Forfalt" }) : null);
}

function renderInvoice(data, preview = {}) {
  const today = isoToday();
  const conf = data.confidence || {};
  const unsure = (field) => (conf[field] ?? 1) < INVOICE_UNSURE;
  const plan = planInvoiceImport(data, Store.invoices(), (fp) => !!Store.setting(`invoicedoc:${fp}`), today);
  const reminder = data.doc_type === "reminder";
  const due = isIsoDate(data.due) ? data.due : !reminder && plan.lines.length === 1 ? plan.lines[0].due : null;
  const thumb = !preview.url ? null : preview.pdf
    ? el("a", { class: "invoice-thumb is-pdf", href: preview.url, target: "_blank", rel: "noopener", text: "Åpne PDF-en" })
    : el("a", { class: "invoice-thumb", href: preview.url, target: "_blank", rel: "noopener", title: "Åpne bildet" },
      el("img", { src: preview.url, alt: "Fakturaen" }));
  const summary = el("div", { class: "invoice-summary" },
    invoiceField(reminder ? "Purring fra" : "Fra", data.sender || "Ukjent"),
    invoiceField(reminder ? "Totalt" : "Beløp", `${kr(plan.total)}${data.foreign ? ` (${data.foreign})` : ""}`, { unsure: unsure("amount") }),
    invoiceField("Forfall", due ? dueText(due, today) : reminder ? el("span", { class: "invoice-overdue", text: "Snarest" }) : "Står ikke",
      { unsure: unsure("due") }),
    copyField("Kontonummer", data.account_number, unsure("account_number")),
    copyField("KID", data.kid, unsure("kid")));
  const save = document.getElementById("invoiceSaveBtn");
  const body = document.getElementById("invoiceBody");
  if (plan.status === "duplicate") {
    body.replaceChildren(el("div", { class: "invoice-head" }, thumb, summary),
      el("p", { class: "invoice-error", text: "Dette dokumentet er lest inn før. Ingenting ble endret." }));
    save.hidden = true;
    return;
  }

  const fresh = plan.lines.some((l) => !l.match);
  const select = el("select", { id: "invoiceItem" },
    el("option", { value: "", text: "Ny regning …" }),
    ...invoiceItems().map((it) => el("option", { value: it.id, text: it.name, selected: it.id === data.item })));
  const edits = plan.lines.map((l) => ({ ym: l.ym, amount: l.amount }));
  const effect = el("div", { class: "invoice-effect" });
  const warn = el("p", { class: "invoice-warn" });

  const lineRows = plan.lines.map((l, i) => {
    const label = [l.invoice_no ? `Faktura ${l.invoice_no}` : plan.lines.length > 1 ? "Uten fakturanummer" : "Fakturaen",
      l.period_start ? `${shortDate(l.period_start).replace(/^\S+ /, "")}–${l.period_end ? `${shortDate(l.period_end).replace(/^\S+ /, "")} ${l.period_end.slice(0, 4)}` : ""}` : ""]
      .filter(Boolean).join(" · ");
    const head = el("div", { class: "invoice-line-head" }, el("b", { text: label }),
      l.due ? el("span", { class: "muted" }, " forfall ", dueText(l.due, today)) : null);
    if (l.match) {
      const it = Store.item(l.match.item_id);
      return el("div", { class: "invoice-line is-known" }, head,
        el("div", { class: "invoice-line-known" }, el("span", { class: "invoice-known", text: "Finnes fra før" }),
          ` ${kr(l.match.amount)} på ${it?.name || "en post"}, ${monthYear(l.match.ym)}`));
    }
    const month = el("input", { type: "month", value: l.ym, "aria-label": "Måned" });
    const amount = el("input", { type: "text", inputmode: "numeric", value: String(l.amount), "aria-label": "Beløp" });
    month.addEventListener("input", () => { edits[i].ym = month.value || l.ym; update(); });
    amount.addEventListener("input", () => { edits[i].amount = parseAmount(amount.value); update(); });
    return el("div", { class: "invoice-line" }, head, el("div", { class: "invoice-line-edit" }, month, amount, el("span", { text: "kr" })));
  });

  function update() {
    const itemId = select.value;
    const target = Store.item(itemId);
    const sum = plan.lines.reduce((s, l, i) => s + (l.match ? l.match.amount : edits[i].amount || 0), 0);
    const bad = edits.some((e, i) => !plan.lines[i].match && !(Number.isFinite(e.amount) && e.amount > 0));
    warn.textContent = bad ? "Et beløp er ikke et tall."
      : sum !== plan.total ? `Linjene blir ${kr(sum)}, men totalen er ${kr(plan.total)}. Sjekk beløpene mot fakturaen.` : "";
    warn.hidden = !warn.textContent;
    save.disabled = bad;
    save.textContent = fresh ? "Lagre" : "Oppdater";
    if (!fresh) {
      effect.replaceChildren(el("p", { class: "hint", text: "Alle fakturaene finnes fra før, så ingen nye beløp føres. «Oppdater» fyller inn det som manglet på dem (fakturanummer, periode, forfall)." }));
      return;
    }
    if (!target) {
      const first = plan.lines.find((l) => !l.match);
      effect.replaceChildren(el("p", { class: "hint", text: `Lager en ny regning, ${data.name || data.sender || "Regning"}, på ${kr(first.amount)} i måneden${first.due ? ` med trekk den ${Number(first.due.slice(8))}.` : ""}, og fører fakturaene på den. Du ser over regningen etterpå.` }));
      return;
    }
    // What each month of the bill becomes: the sum of its invoices
    const rows = invoiceRows(plan, itemId, edits).filter((r, i) => !plan.lines[i].match);
    const sums = invoiceSums(Store.invoices(), rows);
    const months = [...new Set(rows.map((r) => r.ym))].sort();
    effect.replaceChildren(
      el("p", { class: "hint", text: `Beløpet for ${target.name} i en måned blir summen av fakturaene for måneden. Det erstatter det som var ført der fra før.` }),
      el("ul", { class: "invoice-months" }, ...months.map((ym) => {
        const acts = Store.actualsFor(ym);
        const now = acts.has(itemId) ? acts.get(itemId) : null;
        const next = sums.get(`${itemId}|${ym}`);
        return el("li", {}, el("b", { text: `${monthYear(ym)}: ` }),
          now === null ? `ingenting ført → blir ${kr(next)}` : `allerede ført ${kr(now)} → ${now === next ? "blir stående" : `erstattes med ${kr(next)}`}`);
      })));
  }
  select.addEventListener("change", update);

  body.replaceChildren(
    el("div", { class: "invoice-head" }, thumb, summary),
    el("div", { class: "invoice-lines" }, ...lineRows),
    warn,
    fresh ? el("div", { class: `field${unsure("item") ? " is-unsure" : ""}` }, el("label", { for: "invoiceItem", text: "Før på" }), select,
      unsure("item") ? el("span", { class: "invoice-unsure", text: "Claude var usikker på posten" }) : null) : null,
    effect);
  update();
  save.hidden = false;
  save.onclick = () => storeInvoice(plan, data, select.value, edits);
}

function storeInvoice(plan, data, itemId, edits) {
  invoiceDialog().close();
  let created = null;
  let rows = [];
  Store.batch(plan.status === "update" ? "Oppdaterte fakturaer" : "Faktura", () => {
    const fresh = plan.lines.find((l) => !l.match);
    if (fresh && !Store.item(itemId)) {
      created = itemId = Store.saveItem({ kind: "expense", name: data.name || data.sender || "Regning", category: data.category || "",
        type: "fixed", mode: "bill", frequency: 1, amount: fresh.amount, due_day: fresh.due ? Number(fresh.due.slice(8)) : null,
        pay_method: "efaktura", person_id: defaultPerson(), sort: Store.items().length });
    }
    rows = invoiceRows(plan, itemId, edits);
    for (const row of rows) Store.saveInvoice(row);
    Store.setSetting(`invoicedoc:${plan.fingerprint}`, { date: isoToday() }, "Faktura lest");
    // Each month a new invoice counts for: the bill's amount is the sum of its invoices
    const sums = invoiceSums(Store.invoices(), []);
    for (const r of rows.filter((x, i) => !plan.lines[i].match)) Store.setActual(r.item_id, r.ym, sums.get(`${r.item_id}|${r.ym}`));
  });
  render();
  const added = rows.filter((x, i) => !plan.lines[i].match);
  const name = Store.item(itemId)?.name || "regningen";
  showToast(added.length
    ? `${name}: ${added.map((r) => `${kr(r.amount)} i ${MONTH_NAMES[Number(r.ym.slice(5)) - 1]}`).join(", ")}`
    : "Fakturaene er oppdatert", () => undoSteps(1));
  if (created) openItemDialog(Store.item(created));
}

function initInvoices() {
  const input = document.getElementById("invoiceFile");
  document.getElementById("invoiceBtn").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files[0];
    input.value = "";
    startInvoice(file);
  });
  document.getElementById("invoiceCancelBtn").addEventListener("click", () => { invoiceRun++; invoiceDialog().close(); });
}
