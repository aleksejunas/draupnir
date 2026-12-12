// Bills from invoices: a screenshot or a PDF of an invoice is read by Claude
// (the same model and API key as receipts, receipt.js). The amount goes on an
// existing bill for the month it is due, or becomes a new bill.
// Account number and KID are shown to copy, not stored.

// Bills an invoice can go on: expenses not entered purchase by purchase,
// paid monthly, quarterly or yearly
function invoiceItems() {
  return Store.items().filter((it) => it.kind === "expense" && !it.interval_days && !it.once_date
    && itemMode(it) !== "spending" && !isHiddenPrivate(it) && !isArchived(it))
    .sort((a, b) => a.name.localeCompare(b.name, "nb"));
}

function invoiceSchema(keys) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["is_invoice", "sender", "amount", "currency", "due_date", "account_number", "kid", "item", "name", "category"],
    properties: {
      is_invoice: { type: "boolean" },
      sender: { type: "string" },
      amount: { type: "number" },
      currency: { type: "string", enum: ["NOK", "USD", "EUR", "GBP", "SEK", "DKK"] },
      due_date: { type: "string" },
      account_number: { type: "string" },
      kid: { type: "string" },
      item: { type: "string", enum: [...keys, ""] },
      name: { type: "string" },
      category: { type: "string" },
    },
  };
}

function invoicePrompt(items, keyOf) {
  return [
    "Du leser fakturaer (regninger) for et norsk husholdningsbudsjett.",
    "",
    "Svar med:",
    "- is_invoice: false hvis dokumentet ikke er en faktura, et giro eller en betalingsoppfordring, ellers true.",
    "- sender: hvem fakturaen er fra, kort (f.eks. «Fjordkraft», «Gjensidige», «Telenor»).",
    "- amount: beløpet som skal betales, i valutaen på fakturaen.",
    "- currency: NOK for norske kroner (også når det står kr eller ingenting), ellers USD, EUR, GBP, SEK eller DKK.",
    "- due_date: forfallsdatoen som ÅÅÅÅ-MM-DD, eller tom streng hvis den ikke står.",
    "- account_number: kontonummeret det skal betales til, bare sifre (11 for norske kontonumre), ellers tom streng.",
    "- kid: KID-nummeret, bare sifre, ellers tom streng.",
    "- item: hvilken budsjettpost fakturaen hører til, ut fra hva den gjelder (strøm, forsikring, telefon …).",
    "  Velg ikke en post bare fordi den ligner litt: passer ingen, bruk tom streng.",
    "- name og category: når item er tom, et forslag til ny post (f.eks. «Strøm» / «Bolig», «Innboforsikring» / «Forsikring»).",
    "  Når item er valgt: tomme strenger.",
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
      max_tokens: 2000,
      system: invoicePrompt(items, keyOf),
      output_config: { effort: "low", format: { type: "json_schema", schema: invoiceSchema([...idOf.keys()]) } },
      messages: [{
        role: "user",
        content: [
          ...(pdf ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }]
            : tiles.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }))),
          { type: "text", text: "Les denne fakturaen." },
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
  const date = /^\d{4}-\d{2}-\d{2}$/.test(data.due_date) && data.due_date <= isoToday() ? data.due_date : isoToday();
  const rate = (await rateOn(data.currency, date))?.rate || fxRate(data.currency);
  return { ...data, foreign: fxText(data.currency, data.amount), amount: data.amount * rate * (1 + fxMarkup() / 100) };
}

// ---- The dialog ----

const invoiceDialog = () => document.getElementById("invoiceDialog");
let invoiceRun = 0;

async function startInvoice(file) {
  if (!file) return;
  const run = ++invoiceRun;
  const body = document.getElementById("invoiceBody");
  const setBody = (...nodes) => { if (run === invoiceRun) body.replaceChildren(...nodes); };
  document.getElementById("invoiceSaveBtn").hidden = true;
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
    renderInvoice(await invoiceInKroner(data));
  } catch (e) {
    if (!(e instanceof ReceiptError)) console.warn("invoice", e);
    setBody(el("p", { class: "invoice-error", text: e instanceof ReceiptError ? e.message : "Fakturaen kunne ikke leses. Legg regningen inn for hånd." }));
  }
}

// "12345678903" -> "1234 56 78903"
const accountNumberText = (n) => (/^\d{11}$/.test(n) ? `${n.slice(0, 4)} ${n.slice(4, 6)} ${n.slice(6)}` : n);

function copyRow(label, value) {
  if (!value) return null;
  const btn = el("button", { type: "button", class: "btn-ghost btn-small", text: "Kopier" });
  btn.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(value); btn.textContent = "Kopiert"; } catch { btn.textContent = "Kunne ikke kopiere"; }
  });
  return el("div", { class: "invoice-row" }, el("span", { class: "muted", text: label }),
    el("span", { class: "invoice-value", text: label === "Kontonummer" ? accountNumberText(value) : value }), btn);
}

function renderInvoice(data) {
  const amount = Math.round(data.amount);
  const due = /^\d{4}-\d{2}-\d{2}$/.test(data.due_date) ? data.due_date : "";
  const items = invoiceItems();
  const select = el("select", { id: "invoiceItem" },
    el("option", { value: "", text: "Ny regning …" }),
    ...items.map((it) => el("option", { value: it.id, text: it.name, selected: it.id === data.item })));
  const month = el("input", { type: "month", id: "invoiceMonth", value: (due || isoToday()).slice(0, 7) });
  const hint = el("p", { class: "hint" });
  const updateHint = () => {
    const it = Store.item(select.value);
    month.parentElement.hidden = !it;
    hint.textContent = it
      ? `${kr(amount)} føres som beløpet for ${it.name} i måneden du velger. Budsjettet for posten endres ikke.`
      : `Lager en ny regning: ${data.name || data.sender || "Regning"}, ${kr(amount)}${due ? ` den ${Number(due.slice(8))}. hver måned` : ""}. Du ser over den før den lagres.`;
  };
  select.addEventListener("change", updateHint);
  document.getElementById("invoiceBody").replaceChildren(
    el("div", { class: "invoice-summary" },
      el("div", { class: "invoice-row" }, el("span", { class: "muted", text: "Fra" }), el("span", { class: "invoice-value", text: data.sender || "Ukjent" })),
      el("div", { class: "invoice-row" }, el("span", { class: "muted", text: "Beløp" }),
        el("span", { class: "invoice-value", text: `${kr(amount)}${data.foreign ? ` (${data.foreign})` : ""}` })),
      due ? el("div", { class: "invoice-row" }, el("span", { class: "muted", text: "Forfall" }), el("span", { class: "invoice-value", text: shortDate(due) })) : null,
      copyRow("Kontonummer", data.account_number),
      copyRow("KID", data.kid)),
    el("div", { class: "field" }, el("label", { for: "invoiceItem", text: "Før på" }), select),
    el("div", { class: "field" }, el("label", { for: "invoiceMonth", text: "Måned" }), month),
    hint);
  updateHint();
  const save = document.getElementById("invoiceSaveBtn");
  save.hidden = false;
  save.onclick = () => {
    const it = Store.item(select.value);
    invoiceDialog().close();
    if (it) {
      const ym = month.value || isoToday().slice(0, 7);
      Store.setActual(it.id, ym, amount);
      render();
      showToast(`${it.name}: ${kr(amount)} i ${MONTH_NAMES[Number(ym.slice(5)) - 1]}`, () => undoSteps(1));
      return;
    }
    openItemDialog(null, { kind: "expense", type: "fixed", mode: "bill", name: data.name || data.sender || "",
      category: data.category || "", due_day: due ? Number(due.slice(8)) : null, pay_method: "efaktura" });
    document.getElementById("fAmount").value = String(amount);
    updateDialogHints();
  };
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
