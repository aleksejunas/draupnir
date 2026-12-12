// Bills from invoices: a screenshot or a PDF of an invoice or a reminder
// (purring) is read by Claude (the same model and API key as receipts,
// receipt.js). Each invoice in it is stored (table invoices) and counts for
// its own month; the month's amount of the bill is the sum of its invoices.
// The same invoice read again (a reminder, the same file twice) is recognised.
// Account number and KID are shown to copy. The KIDs an invoice was billed
// with (its giro's, and each reminder's) are kept, to link bank payments to it.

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

// The KIDs of an invoice: its giro's and every reminder's, separated by spaces
function kidList(r) {
  return String(r?.kid || "").split(" ").filter(Boolean);
}
const withKid = (kids, kid) => [...new Set([...String(kids || "").split(" "), kid || ""].filter(Boolean))].join(" ") || null;

// The stored invoice a line is, if any: same creditor and invoice number;
// a giro's KID with the same period (or due date: a creditor may use one KID
// every month); or, when one of them has no number, the same period (or due
// date) and amount
function findInvoice(existing, creditor, line, kid) {
  const same = existing.filter((r) => r.creditor === creditor);
  const samePeriod = (x) => (line.period_start ? x.period_start === line.period_start : !!line.due && x.due === line.due);
  if (line.invoice_no) {
    const r = same.find((x) => x.invoice_no === line.invoice_no);
    if (r) return r;
  }
  if (kid) {
    const r = same.find((x) => kidList(x).includes(kid) && (!x.invoice_no || !line.invoice_no) && samePeriod(x));
    if (r) return r;
  }
  return same.find((x) => (!x.invoice_no || !line.invoice_no) && x.amount === line.amount && samePeriod(x)) || null;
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
  const docKid = invoiceDigits(data.kid) || null; // stored on every invoice in it, to link payments
  const planned = lines.map((line) => {
    const match = findInvoice(existing.filter((r) => !taken.has(r.id)), creditor, line, kid);
    if (match) taken.add(match.id);
    const id = match?.id || (line.invoice_no ? `${creditor}:${line.invoice_no}` : kid ? `kid:${kid}` : `inv:${crypto.randomUUID()}`);
    return { ...line, kid, docKid, id, match };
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
      return { ...r, invoice_no: r.invoice_no || l.invoice_no, kid: withKid(r.kid, l.docKid), period_start: r.period_start || l.period_start,
        period_end: r.period_end || l.period_end, due: r.due || l.due };
    }
    return { id: l.id, item_id: itemId, creditor: plan.creditor, invoice_no: l.invoice_no, kid: withKid(null, l.docKid),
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

// ---- Many documents at once: what to pay (plain logic) ----
// When things have piled up: invoices and reminders read together are matched
// to the same invoices, and each open invoice is paid once, by the newest
// reminder that has it, else its own giro. An invoice that is missing from the
// creditor's newest reminder, though due before it, was most likely paid.

const docDate = (d) => (isIsoDate(d.data.issue_date) ? d.data.issue_date : "");

// docs: [{ name, data }]; existing: stored invoices; allocations: stored payments
// -> { payments: [{ doc, amount, lines, note }], skipped: [{ doc, reason }],
//      likelyPaid: [line], paid: [line], unclear: [line], total }
function paymentList(docs, existing, allocations, today) {
  const rows = new Map(existing.map((r) => [r.id, r]));
  const seen = new Set();
  const read = [];
  const skipped = [];
  // Oldest first, so a reminder finds the giros it is about
  const ordered = [...docs].sort((a, b) => docDate(a).localeCompare(docDate(b)) || (a.data.doc_type === "reminder") - (b.data.doc_type === "reminder"));
  for (const doc of ordered) {
    const plan = planInvoiceImport(doc.data, [...rows.values()], (fp) => seen.has(fp), today);
    if (plan.status === "duplicate") { skipped.push({ doc, reason: "Samme dokument to ganger" }); continue; }
    seen.add(plan.fingerprint);
    for (const r of invoiceRows(plan, "")) rows.set(r.id, { ...rows.get(r.id), ...r });
    read.push({ ...doc, plan, ids: plan.lines.map((l) => l.id), reminder: doc.data.doc_type === "reminder" });
  }
  const line = (id) => rows.get(id);
  const open = invoiceOpen([...rows.values()], allocations);
  const paid = new Set([...rows.keys()].filter((id) => open.get(id) <= 0 && existing.some((r) => r.id === id)));
  // The newest reminder per creditor: an invoice due before it, but not in it, is likely paid
  const newest = new Map();
  for (const d of read.filter((x) => x.reminder)) {
    const n = newest.get(d.plan.creditor);
    if (!n || docDate(d) > docDate(n) || (docDate(d) === docDate(n) && d.ids.length > n.ids.length)) newest.set(d.plan.creditor, d);
  }
  const likelyPaid = new Map(); // id -> the reminder it is missing from
  for (const d of read) {
    const r = newest.get(d.plan.creditor);
    if (!r || !docDate(r)) continue;
    for (const id of d.ids) {
      const due = line(id).due;
      if (!r.ids.includes(id) && !paid.has(id) && due && due < docDate(r)) likelyPaid.set(id, r);
    }
  }
  const isOpen = (id) => !paid.has(id) && !likelyPaid.has(id);
  // Newest reminders first, then the rest, newest first
  const candidates = [...read].sort((a, b) => b.reminder - a.reminder || docDate(b).localeCompare(docDate(a)) || b.ids.length - a.ids.length);
  const coveredBy = new Map();
  const payments = [];
  for (const d of candidates) {
    const mine = d.ids.filter(isOpen);
    if (!mine.length) {
      skipped.push({ doc: d, reason: d.ids.every((id) => paid.has(id)) ? "Er betalt" : "Er trolig betalt" });
      continue;
    }
    const by = mine.map((id) => coveredBy.get(id)).find(Boolean);
    if (by) {
      skipped.push({ doc: d, reason: by.reminder ? `Er med i purringen ${by.name}` : `Dekkes av giroen ${by.name}` });
      continue;
    }
    for (const id of mine) coveredBy.set(id, d);
    // A reminder with an invoice that is paid since: pay what is left of it
    const notOpen = d.ids.filter((id) => !isOpen(id));
    const amount = d.plan.total - notOpen.reduce((s, id) => s + line(id).amount, 0) - mine.reduce((s, id) => s + line(id).amount - open.get(id), 0);
    payments.push({ doc: d, amount, lines: mine.map(line),
      note: notOpen.length ? `Purringen tar også med ${notOpen.map((id) => (line(id).invoice_no ? `faktura ${line(id).invoice_no}` : `fakturaen for ${line(id).ym}`)).join(", ")}, som er betalt: betal ${amount} kr, ikke hele beløpet.` : "" });
  }
  // Due first: a reminder without a date of its own («Snarest») before all
  const dueOf = (p) => (p.doc.reminder && !isIsoDate(p.doc.data.due) ? "" : p.doc.data.due || p.lines.map((l) => l.due).filter(Boolean).sort()[0] || "9999");
  payments.sort((a, b) => dueOf(a).localeCompare(dueOf(b)));
  const unclear = [...rows.values()].filter((r) => read.some((d) => d.ids.includes(r.id)) && isOpen(r.id) && !coveredBy.has(r.id));
  return {
    payments, skipped, unclear,
    likelyPaid: [...likelyPaid].map(([id, r]) => ({ ...line(id), missingFrom: r })),
    paid: [...paid].filter((id) => read.some((d) => d.ids.includes(id))).map(line),
    total: payments.reduce((s, p) => s + p.amount, 0),
    dueOf,
  };
}

// ---- Payments (plain logic) ----
// A bank payment is linked to invoices only when it pays them exactly:
//   a. a KID in it is one of theirs, or
//   b. it went to their creditor's account number,
// and its amount is what is left on the oldest unpaid of those (one, two …).
// Anything else waits, unlinked, to be linked by hand.

const byAge = (a, b) => a.ym.localeCompare(b.ym) || String(a.due || "").localeCompare(String(b.due || "")) || a.id.localeCompare(b.id);

// invoice id -> what is still to pay
function invoiceOpen(invoices, allocations) {
  const paid = new Map();
  for (const a of allocations) paid.set(a.invoice_id, (paid.get(a.invoice_id) || 0) + a.amount);
  return new Map(invoices.map((r) => [r.id, Math.max(0, r.amount - (paid.get(r.id) || 0))]));
}

// tx: { amount (negative: paid out), kid, counterparty } -> [{ id, amount }] or null
function matchPayment(tx, invoices, allocations) {
  if (!(tx.amount < 0)) return null;
  const amount = -tx.amount;
  const open = invoiceOpen(invoices, allocations);
  const unpaid = invoices.filter((r) => open.get(r.id) > 0).sort(byAge);
  // The oldest of `list` whose open amounts add up to exactly the payment
  const exact = (list) => {
    const parts = [];
    let sum = 0;
    for (const r of list) {
      sum += open.get(r.id);
      parts.push({ id: r.id, amount: open.get(r.id) });
      if (sum === amount) return parts;
      if (sum > amount) return null;
    }
    return null;
  };
  if (tx.kid) {
    const parts = exact(unpaid.filter((r) => kidList(r).includes(tx.kid)));
    if (parts) return parts;
  }
  if (tx.counterparty) return exact(unpaid.filter((r) => r.creditor === tx.counterparty));
  return null;
}

// The account number a transaction went to (or came from): 11 digits, also out of a Norwegian IBAN
function txCounterparty(tx) {
  const digits = invoiceDigits(tx.amount < 0 ? tx.to : tx.from);
  return digits.length >= 11 ? digits.slice(-11) : null;
}

// A KID in a transaction: a number in its text equal to a KID of a stored invoice
function txKid(tx, kids) {
  if (tx.kid && kids.has(tx.kid)) return tx.kid;
  const text = `${tx.text || ""} ${tx.ref || ""}`;
  for (const run of text.match(/\d[\d ]*\d/g) || []) {
    for (const candidate of [run.replace(/ /g, ""), ...run.split(" ")]) if (kids.has(candidate)) return candidate;
  }
  return null;
}

// "paid" | "partial" | "unpaid", with the amount paid and the last payment date
function invoiceStatus(invoice, allocations) {
  const mine = allocations.filter((a) => a.invoice_id === invoice.id);
  const paid = mine.reduce((s, a) => s + a.amount, 0);
  const date = mine.map((a) => a.tx_date).sort().at(-1) || null;
  return { paid, date, state: paid >= invoice.amount ? "paid" : paid > 0 ? "partial" : "unpaid" };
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
    required: ["is_invoice", "doc_type", "sender", "issue_date", "amount", "currency", "due", "account_number", "kid", "line_items", "item", "name", "category", "confidence"],
    properties: {
      is_invoice: { type: "boolean" },
      doc_type: { type: "string", enum: ["invoice", "reminder"] },
      sender: { type: "string" },
      issue_date: { type: "string" },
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
    "- issue_date: datoen dokumentet er laget (fakturadato, purredato) som ÅÅÅÅ-MM-DD, eller tom streng hvis den ikke står.",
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

// ---- Payments (in the database) ----

// Every KID of the stored invoices
function invoiceKids() {
  return new Set(Store.invoices().flatMap(kidList));
}

// A transaction not yet linked (and not set by hand): linked to the invoices it pays exactly
function autoLinkTx(txId) {
  const tx = Store.transactions().find((t) => t.id === txId);
  if (!tx || tx.manual || tx.amount >= 0) return;
  const allocations = Store.allocations();
  if (allocations.some((a) => a.tx_id === txId)) return; // done before: fetching again changes nothing
  const parts = matchPayment(tx, Store.invoices(), allocations);
  for (const p of parts || []) Store.saveAllocation({ tx_id: tx.id, tx_date: tx.date, invoice_id: p.id, amount: p.amount });
}

// After new invoices: payments that came before them may pay them now
function relinkTransactions() {
  for (const t of Store.transactions()) if (t.amount < 0 && !t.manual) autoLinkTx(t.id);
}

// For the bank feed: the bill of the invoices a new transaction would pay exactly
function invoiceItemForTx(t, kids) {
  const parts = matchPayment({ amount: t.amount, kid: txKid(t, kids), counterparty: txCounterparty(t) }, Store.invoices(), Store.allocations());
  return parts ? Store.invoices().find((r) => r.id === parts[0].id)?.item_id || null : null;
}

// Invoices of an item, oldest first, with their status and the payments on them
function itemInvoices(itemId) {
  const allocations = Store.allocations();
  const txs = new Map(Store.transactions().map((t) => [t.id, t]));
  return Store.invoices().filter((r) => r.item_id === itemId).sort(byAge).map((r) => ({
    ...r, status: invoiceStatus(r, allocations),
    payments: allocations.filter((a) => a.invoice_id === r.id).map((a) => ({ ...a, tx: txs.get(a.tx_id) || null })),
  }));
}

// Payments on bills with invoices that pay none of them (and weren't set so by hand)
function unlinkedTransactions() {
  const invoiced = new Set(Store.invoices().map((r) => r.item_id));
  const linked = new Set(Store.allocations().map((a) => a.tx_id));
  return Store.transactions().filter((t) => t.amount < 0 && !t.manual && invoiced.has(t.item_id) && !linked.has(t.id)
    && !isHiddenPrivate(Store.item(t.item_id) || {}));
}

// For «Snart»: invoices past due and not paid, and payments not linked
function unpaidInvoiceReminders(today) {
  if (!Store.invoices().length) return [];
  const out = [];
  for (const it of Store.items()) {
    if (isHiddenPrivate(it)) continue;
    const late = itemInvoices(it.id).filter((r) => r.status.state !== "paid" && r.due && r.due < today);
    if (!late.length) continue;
    const owed = late.reduce((s, r) => s + r.amount - r.status.paid, 0);
    out.push({ kind: "invoice", invoiceItem: it, text: `${it.name}: ${late.length === 1 ? "1 faktura" : `${late.length} fakturaer`} ikke betalt`,
      meta: `Forfalt ${longDate(late[0].due)}${late.length > 1 ? " og senere" : ""}`, amount: `−${kr(owed)}` });
  }
  const loose = unlinkedTransactions();
  if (loose.length) {
    out.push({ kind: "invoice", unlinkedPayments: true, text: `${loose.length} ${loose.length === 1 ? "betaling" : "betalinger"} uten faktura`,
      meta: "Fra banken, på regninger med fakturaer. Velg hvilke fakturaer de betaler." });
  }
  return out;
}

// ---- Invoices in the item dialog ----

function paymentLabel(a) {
  return a.tx ? `${shortDate(a.tx.date)} ${a.tx.date.slice(0, 4)} · ${kr(-a.tx.amount)}${a.amount !== -a.tx.amount ? ` (${kr(a.amount)} her)` : ""}`
    : `merket betalt ${longDate(a.tx_date)}`;
}

function renderItemInvoices(itemId) {
  const section = document.getElementById("invoiceSection");
  const list = itemId ? itemInvoices(itemId) : [];
  section.hidden = !list.length;
  if (!list.length) return;
  const today = isoToday();
  const unpaid = list.filter((r) => r.status.state !== "paid");
  document.getElementById("invoiceSectionSummary").textContent = unpaid.length
    ? `${unpaid.length} ikke betalt, ${kr(unpaid.reduce((s, r) => s + r.amount - r.status.paid, 0))}` : "alle betalt";
  const redo = () => { renderItemInvoices(itemId); render(); };
  const rows = list.map((r) => {
    const st = r.status;
    const state = st.state === "paid" ? el("span", { class: "invoice-paid", text: "Betalt" })
      : st.state === "partial" ? el("span", { class: "invoice-partial", text: `Delvis betalt: ${kr(st.paid)} av ${kr(r.amount)}` })
      : el("span", { class: r.due && r.due < today ? "invoice-overdue" : "invoice-unpaid", text: r.due && r.due < today ? "Forfalt, ikke betalt" : "Ubetalt" });
    // Each payment on it: tap to see or change what the payment pays
    const paidBy = r.payments.map((a) => a.tx
      ? el("button", { type: "button", class: "link-btn invoice-paid-by", text: paymentLabel(a), onclick: () => openPayment(a.tx.id, redo) })
      : el("span", { class: "muted small invoice-paid-by", text: paymentLabel(a) }));
    const markPaid = el("button", { type: "button", class: "btn-ghost", text: "Merk betalt", onclick: () => {
      Store.saveAllocation({ tx_id: `manual:${today}`, tx_date: today, invoice_id: r.id, amount: r.amount - st.paid });
      redo();
    } });
    const unmark = el("button", { type: "button", class: "btn-ghost", text: "Ikke betalt", onclick: () => {
      Store.batch("Fjernet betaling", () => unlinkInvoice(r.id));
      redo();
    } });
    const remove = el("button", { type: "button", class: "icon-btn", "aria-label": "Slett fakturaen", text: "×", onclick: () => {
      Store.batch("Slettet faktura", () => { unlinkInvoice(r.id); Store.deleteInvoice(r.id); });
      redo();
      showToast("Fakturaen er slettet", () => { undoSteps(1); renderItemInvoices(itemId); });
    } });
    return el("div", { class: "invoice-item-row" },
      el("div", {}, el("b", { text: `${monthYear(r.ym)} · ${kr(r.amount)}` }),
        el("div", { class: "muted small", text: [r.invoice_no ? `Faktura ${r.invoice_no}` : "", r.due ? `forfall ${longDate(r.due)}` : ""].filter(Boolean).join(" · ") }),
        state, ...paidBy),
      el("div", { class: "invoice-item-actions" }, st.state === "paid" ? unmark : markPaid, remove));
  });
  const loose = unlinkedTransactions().filter((t) => t.item_id === itemId);
  if (loose.length) {
    rows.push(el("button", { type: "button", class: "btn-ghost invoice-loose-btn",
      text: `${loose.length} ${loose.length === 1 ? "betaling" : "betalinger"} uten faktura`, onclick: () => openUnlinkedPayments(redo) }));
  }
  document.getElementById("invoiceSectionList").replaceChildren(...rows);
}

// Takes the payments off an invoice. A bank payment taken off is then set by
// hand, so the next fetch doesn't link it again
function unlinkInvoice(invoiceId) {
  for (const a of Store.allocations().filter((x) => x.invoice_id === invoiceId)) {
    Store.deleteAllocation(a.id);
    if (!a.tx_id.startsWith("manual:")) Store.setTransactionManual(a.tx_id, true);
  }
}

// ---- One payment: which invoices it pays ----

const txDialog = () => document.getElementById("txDialog");

function openPayment(txId, after = () => render()) {
  const tx = Store.transactions().find((t) => t.id === txId);
  if (!tx) return;
  const paid = -tx.amount;
  const allocations = Store.allocations();
  const mine = new Map(allocations.filter((a) => a.tx_id === txId).map((a) => [a.invoice_id, a.amount]));
  const open = invoiceOpen(Store.invoices(), allocations.filter((a) => a.tx_id !== txId));
  // Invoices it may pay: its bill's, its creditor's, and those it pays now
  const candidates = Store.invoices().filter((r) => r.item_id === tx.item_id || (tx.counterparty && r.creditor === tx.counterparty) || mine.has(r.id))
    .filter((r) => mine.has(r.id) || open.get(r.id) > 0).sort(byAge);
  const account = Store.accounts().find((a) => a.id === tx.account_id);
  const total = el("p", { class: "hint" });
  const rows = candidates.map((r) => {
    const box = el("input", { type: "checkbox", checked: mine.has(r.id) });
    const amount = el("input", { type: "text", inputmode: "numeric", class: "amount-input", value: String(mine.get(r.id) ?? open.get(r.id)), "aria-label": "Beløp" });
    box.addEventListener("change", update);
    amount.addEventListener("input", () => { box.checked = true; update(); });
    return { r, box, amount, node: el("label", { class: "tx-invoice-row" }, box,
      el("span", {}, el("b", { text: `${monthYear(r.ym)} · ${kr(r.amount)}` }),
        el("span", { class: "muted small", text: ` ${[r.invoice_no ? `faktura ${r.invoice_no}` : "", Store.item(r.item_id)?.name || "", open.get(r.id) < r.amount ? `${kr(open.get(r.id))} igjen` : ""].filter(Boolean).join(" · ")}` })),
      amount) };
  });
  const save = document.getElementById("txSaveBtn");
  function update() {
    const chosen = rows.filter((x) => x.box.checked);
    const sum = chosen.reduce((s, x) => s + (parseAmount(x.amount.value) || 0), 0);
    const bad = chosen.some((x) => !(parseAmount(x.amount.value) > 0));
    total.textContent = bad ? "Et beløp er ikke et tall." : `Fordelt ${kr(sum)} av ${kr(paid)}.${sum > paid ? " Det er mer enn betalingen." : sum < paid ? ` ${kr(paid - sum)} betaler ingen faktura og telles i ${monthYear(tx.ym)}.` : ""}`;
    total.classList.toggle("invoice-warn", bad || sum > paid);
    save.disabled = bad || sum > paid;
  }
  document.getElementById("txTitle").textContent = "Betaling fra banken";
  document.getElementById("txBody").replaceChildren(
    el("div", { class: "invoice-summary" },
      invoiceField("Dato", longDate(tx.date)),
      invoiceField("Beløp", kr(paid)),
      invoiceField("Tekst", tx.text || "–"),
      account ? invoiceField("Konto", account.name) : null,
      invoiceField("Post", Store.item(tx.item_id)?.name || "–")),
    el("h3", { class: "settings-sub", text: "Betaler fakturaene" }),
    rows.length ? el("div", { class: "tx-invoices" }, ...rows.map((x) => x.node)) : el("p", { class: "muted", text: "Ingen ubetalte fakturaer å velge." }),
    total);
  update();
  save.hidden = false;
  save.onclick = () => {
    Store.batch("Fordeling av betaling", () => {
      for (const a of Store.allocations().filter((x) => x.tx_id === txId)) Store.deleteAllocation(a.id);
      for (const x of rows.filter((y) => y.box.checked)) {
        Store.saveAllocation({ tx_id: txId, tx_date: tx.date, invoice_id: x.r.id, amount: parseAmount(x.amount.value) });
      }
      Store.setTransactionManual(txId, true);
    });
    txDialog().close();
    after();
    showToast("Fordelingen er lagret", () => { undoSteps(1); after(); });
  };
  if (!txDialog().open) txDialog().showModal();
}

// «Betalinger uten faktura»: the list; tap one to choose what it pays
function openUnlinkedPayments(after = () => render()) {
  const list = unlinkedTransactions();
  document.getElementById("txTitle").textContent = "Betalinger uten faktura";
  document.getElementById("txSaveBtn").hidden = true;
  document.getElementById("txBody").replaceChildren(
    el("p", { class: "muted small", text: "Betalinger fra banken på regninger med fakturaer, som ikke ble koblet av seg selv fordi beløpet ikke gikk opp i ubetalte fakturaer. Velg hvilke fakturaer de betaler, eller ingen." }),
    list.length ? el("div", { class: "tx-list" }, ...list.map((t) => el("button", { type: "button", class: "tx-list-row", onclick: () => openPayment(t.id, after) },
      el("span", {}, el("b", { text: Store.item(t.item_id)?.name || "–" }), el("span", { class: "muted small", text: ` ${longDate(t.date)} · ${t.text}` })),
      el("span", { class: "tx-amount", text: kr(-t.amount) }))))
      : el("p", { text: "Alle betalinger er koblet." }));
  if (!txDialog().open) txDialog().showModal();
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
  invoiceDialog().querySelector("h2").textContent = "Regning fra faktura";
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

// " · betalt 3. nov. 2026" for a stored invoice
function paidText(invoice) {
  const st = invoiceStatus(invoice, Store.allocations());
  return st.state === "paid" ? ` · betalt ${longDate(st.date)}` : st.state === "partial" ? ` · ${kr(st.paid)} betalt` : " · ikke betalt";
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
          ` ${kr(l.match.amount)} på ${it?.name || "en post"}, ${monthYear(l.match.ym)}`, paidText(l.match)));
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
      el("p", { class: "hint", text: `Beløpet for ${target.name} i en måned blir summen av fakturaene for måneden, i stedet for det banken har ført. Et beløp du har skrevet inn selv, blir stående.` }),
      el("ul", { class: "invoice-months" }, ...months.map((ym) => {
        const acts = Store.actualsFor(ym);
        const now = acts.has(itemId) ? acts.get(itemId) : null;
        const next = sums.get(`${itemId}|${ym}`);
        const label = el("b", { text: `${monthYear(ym)}: ` });
        if (acts.source.get(itemId) === "manual") return el("li", {}, label, `${kr(now)} skrevet inn selv – blir stående (fakturaene gir ${kr(next)}; «Bruk beregnet» i Måned bytter)`);
        return el("li", {}, label, now === null ? `ingenting ført → blir ${kr(next)}`
          : `${acts.source.get(itemId) === "bank" ? "fra banken" : "fra fakturaer"} ${kr(now)} → ${now === next ? "blir stående" : `blir ${kr(next)}`}`);
      })));
  }
  select.addEventListener("change", update);

  body.replaceChildren(...[
    el("div", { class: "invoice-head" }, thumb, summary),
    el("div", { class: "invoice-lines" }, ...lineRows),
    warn,
    fresh ? el("div", { class: `field${unsure("item") ? " is-unsure" : ""}` }, el("label", { for: "invoiceItem", text: "Før på" }), select,
      unsure("item") ? el("span", { class: "invoice-unsure", text: "Claude var usikker på posten" }) : null) : null,
    effect].filter(Boolean));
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
    // Payments that came before the invoices may pay them now (the month's amount is worked out when read)
    relinkTransactions();
  });
  render();
  const added = rows.filter((x, i) => !plan.lines[i].match);
  const name = Store.item(itemId)?.name || "regningen";
  showToast(added.length
    ? `${name}: ${added.map((r) => `${kr(r.amount)} i ${MONTH_NAMES[Number(r.ym.slice(5)) - 1]}`).join(", ")}`
    : "Fakturaene er oppdatert", () => undoSteps(1));
  if (created) openItemDialog(Store.item(created));
}

// ---- Many at once: the payment list ----

const INVOICE_PARALLEL = 3;

async function startInvoiceBatch(files) {
  const run = ++invoiceRun;
  const body = document.getElementById("invoiceBody");
  const title = invoiceDialog().querySelector("h2");
  title.textContent = "Betalingsliste";
  document.getElementById("invoiceSaveBtn").hidden = true;
  invoiceDialog().showModal();
  if (!receiptApiKey()) {
    body.replaceChildren(el("p", { text: "Fakturaene leses av Claude, som kvitteringene. Legg inn API-nøkkelen under Oppsett → Lese kvitteringer først." }));
    return;
  }
  const progress = el("p", { class: "muted" });
  body.replaceChildren(progress);
  const docs = [];
  const errors = [];
  let done = 0;
  const show = () => { progress.textContent = `Claude leser ${files.length} dokumenter … ${done} av ${files.length} ferdig`; };
  show();
  const queue = [...files];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try {
        const data = await invoiceInKroner(isPdf(file) ? await readInvoice([], await blobBase64(file)) : await readInvoice((await prepareReceiptImage(file)).tiles));
        docs.push({ file, data, url: URL.createObjectURL(file), pdf: isPdf(file) });
      } catch (e) {
        if (!(e instanceof ReceiptError)) console.warn("invoice", e);
        errors.push({ file, message: e instanceof ReceiptError ? e.message : "Kunne ikke leses." });
      }
      done++;
      if (run === invoiceRun) show();
    }
  };
  await Promise.all(Array.from({ length: Math.min(INVOICE_PARALLEL, files.length) }, worker));
  if (run !== invoiceRun) return;
  // Named by their date, for «Er med i purringen fra 5. nov. 2026»
  for (const d of docs) d.name = isIsoDate(d.data.issue_date) ? `fra ${longDate(d.data.issue_date)}` : `«${d.file.name}»`;
  renderPaymentList(docs, errors);
}

function renderPaymentList(docs, errors) {
  const today = isoToday();
  const list = paymentList(docs, Store.invoices(), Store.allocations(), today);
  const body = document.getElementById("invoiceBody");
  const kind = (d) => (d.reminder || d.data?.doc_type === "reminder" ? "Purring" : "Faktura");
  const thumb = (d) => el("a", { class: "pay-thumb", href: d.url, target: "_blank", rel: "noopener", text: d.pdf ? "PDF" : "Bilde" });
  const overdue = list.payments.filter((p) => { const due = list.dueOf(p); return due === "" || due < today; });
  const cards = list.payments.map((p) => {
    const d = p.doc;
    const due = list.dueOf(p);
    return el("div", { class: "pay-card" },
      el("div", { class: "pay-card-head" }, el("span", {}, el("b", { text: d.data.sender || "Ukjent" }), el("span", { class: "muted small", text: ` ${kind(d).toLowerCase()} ${d.name}` })),
        el("span", { class: "pay-amount", text: kr(p.amount) })),
      el("div", { class: "invoice-summary" },
        invoiceField("Forfall", due === "" ? el("span", { class: "invoice-overdue", text: "Snarest" }) : due === "9999" ? "Står ikke" : dueText(due, today)),
        copyField("Kontonummer", d.data.account_number, (d.data.confidence?.account_number ?? 1) < INVOICE_UNSURE),
        copyField("KID", d.data.kid, (d.data.confidence?.kid ?? 1) < INVOICE_UNSURE)),
      el("p", { class: "muted small", text: `Dekker ${p.lines.map((l) => `${monthYear(l.ym)}${l.invoice_no ? ` (faktura ${l.invoice_no})` : ""}`).join(", ")}` }),
      p.note ? el("p", { class: "invoice-warn", text: p.note }) : null,
      thumb(d));
  });
  const drop = [
    ...list.skipped.map((x) => el("li", {}, el("b", { text: `${x.doc.data.sender || "Ukjent"}, ${kind(x.doc).toLowerCase()} ${x.doc.name}` }), `: ${x.reason}`)),
    ...list.likelyPaid.map((l) => el("li", {}, el("b", { text: `${l.invoice_no ? `Faktura ${l.invoice_no}` : "Fakturaen"} for ${monthYear(l.ym)}` }),
      `: trolig betalt – den er ikke med i purringen ${l.missingFrom.name}, selv om den forfalt før. Sjekk i nettbanken.`)),
  ];
  // Onto the budget: one choice per creditor
  const groups = new Map();
  for (const d of docs) {
    const key = creditorKey(d.data);
    if (!groups.has(key)) groups.set(key, { docs: [], sender: d.data.sender, item: "", name: "", category: "" });
    const g = groups.get(key);
    g.docs.push(d);
    g.item ||= d.data.item;
    g.name ||= d.data.name || d.data.sender;
    g.category ||= d.data.category;
  }
  const items = invoiceItems();
  const choices = [...groups.values()].map((g) => {
    const select = el("select", {},
      ...items.map((it) => el("option", { value: it.id, text: it.name, selected: it.id === g.item })),
      el("option", { value: "new", text: `Ny regning: ${g.name || "Regning"}`, selected: !g.item }),
      el("option", { value: "", text: "Ikke før på budsjettet" }));
    return { g, select, node: el("div", { class: "field" }, el("label", { text: g.sender || "Ukjent" }), select) };
  });
  body.replaceChildren(...[
    el("div", { class: "pay-total" }, el("span", { text: list.payments.length ? `Skal betales: ${list.payments.length} ${list.payments.length === 1 ? "betaling" : "betalinger"}` : "Ingenting å betale" }),
      el("b", { text: kr(list.total) })),
    overdue.length ? el("p", { class: "invoice-error", text: `${kr(overdue.reduce((s, p) => s + p.amount, 0))} er forfalt eller skal betales snarest. Betal den øverste først.` }) : null,
    ...cards,
    drop.length ? el("h3", { class: "settings-sub", text: "Trenger ikke betales" }) : null,
    drop.length ? el("ul", { class: "pay-drop" }, ...drop) : null,
    list.unclear.length ? el("p", { class: "invoice-warn", text: `Sjekk selv: ${list.unclear.map((l) => `${l.invoice_no ? `faktura ${l.invoice_no}` : "en faktura"} for ${monthYear(l.ym)} (${kr(l.amount)})`).join(", ")} er med i dokumenter som overlapper, så appen vet ikke hvilket du skal betale.` }) : null,
    errors.length ? el("h3", { class: "settings-sub", text: "Kunne ikke leses" }) : null,
    errors.length ? el("ul", { class: "pay-drop" }, ...errors.map((e) => el("li", {}, el("b", { text: e.file.name }), `: ${e.message}`))) : null,
    docs.length ? el("h3", { class: "settings-sub", text: "Før på budsjettet" }) : null,
    docs.length ? el("p", { class: "muted small", text: "Hver faktura føres i sin måned på regningen du velger. Fakturaer som finnes fra før, føres ikke på nytt." }) : null,
    ...choices.map((c) => c.node)].filter(Boolean));
  const save = document.getElementById("invoiceSaveBtn");
  save.hidden = !docs.length;
  save.disabled = false;
  save.textContent = "Før på budsjettet";
  save.onclick = () => storePaymentList(docs, choices.map((c) => ({ g: c.g, value: c.select.value })));
}

// Every document onto the budget, oldest first, on the bill chosen for its creditor
function storePaymentList(docs, choices) {
  invoiceDialog().close();
  let added = 0;
  Store.batch("Fakturaer fra betalingslisten", () => {
    for (const { g, value } of choices) {
      if (!value) continue;
      let itemId = value;
      for (const d of [...g.docs].sort((a, b) => docDate(a).localeCompare(docDate(b)))) {
        const plan = planInvoiceImport(d.data, Store.invoices(), (fp) => !!Store.setting(`invoicedoc:${fp}`), isoToday());
        if (plan.status === "duplicate") continue;
        if (itemId === "new" && plan.lines.some((l) => !l.match)) {
          const first = plan.lines.find((l) => !l.match);
          itemId = Store.saveItem({ kind: "expense", name: g.name || "Regning", category: g.category || "", type: "fixed", mode: "bill", frequency: 1,
            amount: first.amount, due_day: first.due ? Number(first.due.slice(8)) : null, pay_method: "efaktura", person_id: defaultPerson(), sort: Store.items().length });
        }
        if (itemId === "new") continue;
        const rows = invoiceRows(plan, itemId);
        for (const r of rows) Store.saveInvoice(r);
        added += plan.lines.filter((l) => !l.match).length;
        Store.setSetting(`invoicedoc:${plan.fingerprint}`, { date: isoToday() }, "Faktura lest");
      }
    }
    relinkTransactions();
  });
  render();
  showToast(added ? `${added} ${added === 1 ? "faktura" : "fakturaer"} ført på budsjettet` : "Ingen nye fakturaer", () => undoSteps(1));
}

function initInvoices() {
  const input = document.getElementById("invoiceFile");
  document.getElementById("invoiceBtn").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const files = [...input.files];
    input.value = "";
    if (files.length > 1) startInvoiceBatch(files);
    else startInvoice(files[0]);
  });
  document.getElementById("invoiceCancelBtn").addEventListener("click", () => { invoiceRun++; invoiceDialog().close(); });
  document.getElementById("txCancelBtn").addEventListener("click", () => txDialog().close());
}
