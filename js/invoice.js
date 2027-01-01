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
// ym: the month it counts for: the period's month, else the due date. A period
// over several months (a mobile bill: last month's purchases and this month's
// subscription) counts in the month it is due, so each bill gets its own month
function invoiceLines(data, today) {
  const raw = Array.isArray(data.line_items) && data.line_items.length ? data.line_items
    : [{ invoice_no: "", period_start: "", period_end: "", due: data.due, amount: data.amount }];
  return raw.filter((l) => Number.isFinite(l.amount) && Math.round(l.amount) > 0).map((l) => {
    const period_start = isIsoDate(l.period_start) ? l.period_start : null;
    const due = isIsoDate(l.due) ? l.due : null;
    const period_end = isIsoDate(l.period_end) ? l.period_end : null;
    const spans = period_start && period_end && period_start.slice(0, 7) !== period_end.slice(0, 7);
    return {
      invoice_no: String(l.invoice_no || "").replace(/\s+/g, "").toUpperCase() || null,
      period_start,
      period_end,
      due,
      amount: Math.round(l.amount),
      ym: ((spans && due) || period_start || due || today).slice(0, 7),
      ...(raw.length === 1 && invoiceParts(data) ? { parts: invoiceParts(data) } : {}),
    };
  });
}

// What one invoice is made of, when it covers things on different bills
// (insurances: car, house, contents …): [{ text, amount, item }], or null
function invoiceParts(data) {
  if (data.doc_type === "reminder" || !Array.isArray(data.parts)) return null;
  const parts = data.parts.filter((p) => Number.isFinite(p.amount) && Math.round(p.amount) > 0)
    .map((p) => ({ text: String(p.text || "").trim(), amount: Math.round(p.amount), item: p.item || "" }));
  return parts.length >= 2 ? parts : null;
}

// Stored rows as whole invoices: the parts of a split invoice (same doc) as one,
// with the sum, and the rows in parts
function invoiceDocs(rows) {
  const docs = new Map();
  for (const r of rows) {
    const id = r.doc || r.id;
    const d = docs.get(id);
    if (!d) docs.set(id, { ...r, id, parts: [r] });
    else { d.amount += r.amount; d.parts.push(r); d.autopay = d.autopay || r.autopay; }
  }
  return [...docs.values()];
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
  existing = invoiceDocs(existing);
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
  // Read before counts only while its invoices are still there: one deleted
  // (put on the wrong bill) can be read again
  const all = planned.length && planned.every((l) => l.match);
  const status = !all ? "new" : seen(fingerprint) ? "duplicate" : "update";
  return { creditor, lines: planned, fingerprint, status, autopay: !!data.autopay,
    total: Math.round(data.amount) || planned.reduce((s, l) => s + l.amount, 0) };
}

// The rows to store. New lines go on itemId with the month and amount chosen
// (edits[i]); known ones keep theirs and get what they were missing.
// A line with parts becomes one row per bill (edits[i].parts: [{ item, amount, text }]),
// the rows sharing doc; what the parts don't add up to goes on the first
function invoiceRows(plan, itemId, edits = []) {
  const auto = plan.autopay ? 1 : 0;
  return plan.lines.flatMap((l, i) => {
    if (l.match) {
      return l.match.parts.map((r) => ({ ...r, invoice_no: r.invoice_no || l.invoice_no, kid: withKid(r.kid, l.docKid),
        period_start: r.period_start || l.period_start, period_end: r.period_end || l.period_end, due: r.due || l.due,
        autopay: r.autopay || auto }));
    }
    const base = { creditor: plan.creditor, invoice_no: l.invoice_no, kid: withKid(null, l.docKid),
      period_start: l.period_start, period_end: l.period_end, due: l.due, ym: edits[i]?.ym || l.ym, autopay: auto };
    const amount = Number.isFinite(edits[i]?.amount) ? edits[i].amount : l.amount;
    const parts = edits[i]?.parts || l.parts;
    if (!parts) return [{ id: l.id, item_id: itemId, ...base, amount }];
    const byItem = new Map();
    for (const p of parts) {
      const item = p.item || itemId;
      const g = byItem.get(item) || { texts: [], amount: 0 };
      if (p.text) g.texts.push(p.text);
      g.amount += Number.isFinite(p.amount) ? p.amount : 0;
      byItem.set(item, g);
    }
    const groups = [...byItem];
    groups[0][1].amount += amount - groups.reduce((s, [, g]) => s + g.amount, 0);
    return groups.map(([item, g]) => ({ id: `${l.id}#${item}`, item_id: item, doc: l.id, part: g.texts.join(", ") || null, ...base, amount: g.amount }));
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
  // Whole invoices: the parts of a split one count together
  const whole = new Map(invoiceDocs([...rows.values()]).map((x) => [x.id, x]));
  const line = (id) => whole.get(id);
  const rowOpen = invoiceOpen([...rows.values()], allocations);
  const open = new Map([...whole].map(([id, x]) => [id, x.parts.reduce((s, r) => s + rowOpen.get(r.id), 0)]));
  const stored = new Set(invoiceDocs(existing).map((x) => x.id));
  const paid = new Set([...whole.keys()].filter((id) => open.get(id) <= 0 && stored.has(id)));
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
  let payments = [];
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
  const unclear = [...whole.values()].filter((r) => read.some((d) => d.ids.includes(r.id)) && isOpen(r.id) && !coveredBy.has(r.id));
  // Drawn automatically (AvtaleGiro): listed, but not to pay
  const auto = payments.filter((p) => p.doc.data.autopay);
  payments = payments.filter((p) => !p.doc.data.autopay);
  return {
    payments, skipped, unclear, auto,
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

const byAge = (a, b) => a.ym.localeCompare(b.ym) || String(a.due || "").localeCompare(String(b.due || ""))
  || (a.doc || a.id).localeCompare(b.doc || b.id) || a.id.localeCompare(b.id);

// invoice id -> what is still to pay
function invoiceOpen(invoices, allocations) {
  const paid = new Map();
  for (const a of allocations) paid.set(a.invoice_id, (paid.get(a.invoice_id) || 0) + a.amount);
  return new Map(invoices.map((r) => [r.id, Math.max(0, r.amount - (paid.get(r.id) || 0))]));
}

// tx: { amount (negative: paid out), kid, counterparty } -> [{ id, amount }] or null
// How far a payment may be from an invoice's sum and still pay it, in kroner
const INVOICE_ROUNDING = 2;

function matchPayment(tx, invoices, allocations) {
  if (!(tx.amount < 0)) return null;
  const amount = -tx.amount;
  const open = invoiceOpen(invoices, allocations);
  const unpaid = invoices.filter((r) => open.get(r.id) > 0).sort(byAge);
  // The oldest of `list` whose open amounts add up to the payment, within
  // `slack` kroner (all parts of a split invoice, never some of them)
  const exact = (list, slack = 0) => {
    const parts = [];
    let sum = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      sum += open.get(r.id);
      parts.push({ id: r.id, amount: open.get(r.id) });
      if (list[i + 1] && (list[i + 1].doc || list[i + 1].id) === (r.doc || r.id)) continue;
      if (Math.abs(sum - amount) <= slack) return parts;
      if (sum > amount + slack) return null;
    }
    return null;
  };
  // The exact sum first; then within a few kroner, since the bank rounds the
  // payment (1 499,60 → 1 500) and the parts are rounded one by one
  const either = (list) => exact(list) || exact(list, INVOICE_ROUNDING);
  if (tx.kid) {
    const parts = either(unpaid.filter((r) => kidList(r).includes(tx.kid)));
    if (parts) return parts;
  }
  if (tx.counterparty) return either(unpaid.filter((r) => r.creditor === tx.counterparty));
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
  const ids = new Set(invoice.parts ? invoice.parts.map((r) => r.id) : [invoice.id]);
  const mine = allocations.filter((a) => ids.has(a.invoice_id));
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
    required: ["is_invoice", "doc_type", "sender", "issue_date", "amount", "currency", "due", "account_number", "kid", "line_items", "parts", "autopay", "min_amount", "item", "name", "category", "confidence"],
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
      parts: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["text", "amount", "item"],
          properties: { text: { type: "string" }, amount: { type: "number" }, item: { type: "string", enum: [...keys, ""] } },
        },
      },
      autopay: { type: "boolean" },
      min_amount: { type: "number" },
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
    "- parts: hva fakturaen består av, når én faktura dekker flere ting som kan høre til hver sin budsjettpost (for eksempel",
    "  forsikringer: bil, hus, innbo, reise, ulykke). Én del per ting: text (kort, f.eks. «Bilforsikring» eller «Innbo»), amount (hva",
    "  delen koster på denne fakturaen) og item (budsjettposten for delen, tom streng hvis ingen passer). Delene skal til sammen bli",
    "  amount. Bruk en tom liste for en purring, og når fakturaen gjelder én ting. Ikke del opp i mva, gebyrer eller flere linjer for samme ting.",
    "  En mobilregning med kjøp fra tredjepart (Strex, «betalt med mobilen», «tredjepartstjenester», «kjøp av varer og",
    "  innholdstjenester», EasyPark eller annen parkering; se også spesifikasjonen på de neste sidene) deles også: abonnementet er én del, og hver slik tjeneste er sin egen del (text f.eks. «EasyPark» eller",
    "  «Strex-kjøp»), på parkeringsposten for parkering hvis den finnes, ellers tom streng. Flere parkeringer er én del.",
    "- min_amount: minstebeløpet du kan betale, når dokumentet har et i tillegg til totalbeløpet (kredittkortfaktura:",
    "  «minstebeløp», «minste beløp å betale», «laveste beløp», «minimum»), i valutaen på dokumentet. 0 hvis det ikke står.",
    "- autopay: true hvis dokumentet sier at beløpet trekkes automatisk (AvtaleGiro, autotrekk, «trekkes fra kontoen din», «belastes konto»), ellers false.",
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
  return { ...data, item: idOf.get(data.item) || "", parts: (data.parts || []).map((p) => ({ ...p, item: idOf.get(p.item) || "" })) };
}

// A foreign invoice in kroner, with the rate on the due date (or today)
async function invoiceInKroner(data) {
  if (!data.currency || data.currency === "NOK" || !FX_CURRENCIES[data.currency]) return data;
  const date = isIsoDate(data.due) && data.due <= isoToday() ? data.due : isoToday();
  const factor = ((await rateOn(data.currency, date))?.rate || fxRate(data.currency)) * (1 + fxMarkup() / 100);
  return { ...data, foreign: fxText(data.currency, data.amount), amount: data.amount * factor,
    min_amount: data.min_amount ? data.min_amount * factor : 0,
    line_items: (data.line_items || []).map((l) => ({ ...l, amount: l.amount * factor })),
    parts: (data.parts || []).map((p) => ({ ...p, amount: p.amount * factor })) };
}

// ---- Payments (in the database) ----

// Every KID of the stored invoices
function invoiceKids() {
  return new Set(visibleInvoices().flatMap(kidList));
}

// A transaction not yet linked (and not set by hand): linked to the invoices it pays exactly
function autoLinkTx(txId) {
  const tx = Store.transactions().find((t) => t.id === txId);
  if (!tx || tx.manual || tx.amount >= 0) return;
  const allocations = Store.allocations();
  if (allocations.some((a) => a.tx_id === txId)) return; // done before: fetching again changes nothing
  const parts = matchBankPayment(tx, visibleInvoices(), allocations);
  for (const p of parts || []) {
    // The bank's payment takes the place of a «Merk betalt» on the invoice
    for (const m of allocations) if (m.invoice_id === p.id && m.tx_id.startsWith("manual:")) Store.deleteAllocation(m.id);
    Store.saveAllocation({ tx_id: tx.id, tx_date: tx.date, invoice_id: p.id, amount: p.amount });
  }
}

// The open invoices a payment pays; else those only marked paid by hand
// («Merk betalt» before the bank drew it), which the payment then pays
function matchBankPayment(tx, invoices, allocations) {
  return matchPayment(tx, invoices, allocations)
    || matchPayment(tx, invoices, allocations.filter((a) => !a.tx_id.startsWith("manual:")));
}

// After new invoices: payments that came before them may pay them now
function relinkTransactions() {
  for (const t of Store.transactions()) if (t.amount < 0 && !t.manual) autoLinkTx(t.id);
}

// For the bank feed: the bill of the invoices a new transaction would pay exactly
function invoiceItemForTx(t, kids) {
  const parts = matchBankPayment({ amount: t.amount, kid: txKid(t, kids), counterparty: txCounterparty(t) }, visibleInvoices(), Store.allocations());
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
    // AvtaleGiro: nothing to pay by hand, but the draw hasn't been seen
    const what = late.every((r) => r.autopay) ? "trekket er ikke kommet" : `${late.length === 1 ? "1 faktura" : `${late.length} fakturaer`} ikke betalt`;
    out.push({ kind: "invoice", invoiceItem: it, text: `${it.name}: ${what}`,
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
  const all = visibleInvoices();
  // A part of a split invoice: paid, unpaid and deleted together with the other parts
  const wholeOf = (r) => (r.doc ? all.filter((x) => x.doc === r.doc) : [r]);
  const rows = list.map((r) => {
    const st = r.status;
    const others = wholeOf(r).filter((x) => x.id !== r.id).sort((a, b) => b.amount - a.amount);
    const partOf = others.length ? el("div", { class: "muted small invoice-part-of" },
      `Del av ${r.invoice_no ? `faktura ${r.invoice_no}` : "en faktura"} på ${kr(r.amount + others.reduce((s, x) => s + x.amount, 0))}${r.part ? ` (her: ${r.part})` : ""}. Også: `,
      others.map((x) => `${Store.item(x.item_id)?.name || "en slettet post"} ${kr(x.amount)}`).join(", ")) : null;
    const state = st.state === "paid" ? el("span", { class: "invoice-paid", text: "✓ Betalt" })
      : st.state === "partial" ? el("span", { class: "invoice-partial", text: `Delvis betalt: ${kr(st.paid)} av ${kr(r.amount)}` })
      : el("span", { class: r.due && r.due < today ? "invoice-overdue" : "invoice-unpaid", text: r.due && r.due < today ? "Forfalt, ikke betalt" : "Ubetalt" });
    // Each payment on it: tap to see or change what the payment pays
    const paidBy = r.payments.map((a) => a.tx
      ? el("button", { type: "button", class: "link-btn invoice-paid-by", text: paymentLabel(a), onclick: () => openPayment(a.tx.id, redo) })
      : el("span", { class: "muted small invoice-paid-by", text: paymentLabel(a) }));
    const markPaid = el("button", { type: "button", class: "btn-ghost invoice-mark-paid", text: others.length ? `Merk hele fakturaen betalt (${others.length + 1} poster)` : "Merk betalt", onclick: () => {
      const allocations = Store.allocations();
      Store.batch("Merket betalt", () => {
        for (const x of wholeOf(r)) {
          const left = x.amount - invoiceStatus(x, allocations).paid;
          if (left > 0) Store.saveAllocation({ tx_id: `manual:${today}`, tx_date: today, invoice_id: x.id, amount: left });
        }
      });
      redo();
    } });
    const unmark = el("button", { type: "button", class: "btn-ghost invoice-unmark", text: others.length ? `Ikke betalt (alle ${others.length + 1} poster)` : "Ikke betalt", onclick: () => {
      Store.batch("Fjernet betaling", () => { for (const x of wholeOf(r)) unlinkInvoice(x.id); });
      redo();
    } });
    const remove = el("button", { type: "button", class: "icon-btn", "aria-label": others.length ? "Slett fakturaen (alle delene)" : "Slett fakturaen", text: "×", onclick: () => {
      Store.batch("Slettet faktura", () => { for (const x of wholeOf(r)) { unlinkInvoice(x.id); Store.deleteInvoice(x.id); } });
      redo();
      showToast("Fakturaen er slettet", () => { undoSteps(1); renderItemInvoices(itemId); });
    } });
    const look = st.state === "paid" ? "is-paid" : st.state === "partial" ? "is-partial" : r.due && r.due < today ? "is-overdue" : "is-unpaid";
    return el("div", { class: `invoice-item-row ${look}` },
      el("div", {}, el("b", { text: `${monthYear(r.ym)} · ${kr(r.amount)}` }),
        el("div", { class: "muted small", text: [r.invoice_no ? `Faktura ${r.invoice_no}` : "", r.due ? `forfall ${longDate(r.due)}` : "", r.autopay ? "autotrekk" : ""].filter(Boolean).join(" · ") }),
        partOf, state, ...paidBy),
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
  const candidates = visibleInvoices().filter((r) => r.item_id === tx.item_id || (tx.counterparty && r.creditor === tx.counterparty) || mine.has(r.id))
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
      account ? invoiceField("Konto", accountLabel(account)) : null,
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
  const plan = planInvoiceImport(data, visibleInvoices(), (fp) => !!Store.setting(`invoicedoc:${fp}`), today);
  const reminder = data.doc_type === "reminder";
  const due = isIsoDate(data.due) ? data.due : !reminder && plan.lines.length === 1 ? plan.lines[0].due : null;
  // A credit card bill: pay all of it or the minimum
  const min = Math.round(Number(data.min_amount) || 0);
  const minAmount = min > 0 && min < plan.total ? min : 0;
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
    copyField("KID", data.kid, unsure("kid")),
    data.autopay ? invoiceField("Betales", "Trekkes automatisk (AvtaleGiro)") : null,
    minAmount ? invoiceField("Minstebeløp", kr(minAmount)) : null);
  const save = document.getElementById("invoiceSaveBtn");
  const body = document.getElementById("invoiceBody");
  if (plan.status === "duplicate") {
    body.replaceChildren(el("div", { class: "invoice-head" }, thumb, summary),
      // Say where it is, so it can be found (and deleted there to read it again)
      (() => {
        const names = [...new Set(plan.lines.flatMap((l) => l.match?.parts || []).map((r) => Store.item(r.item_id)?.name).filter(Boolean))];
        const where = names.length ? ` Det ligger på ${names.length === 1 ? "posten" : "postene"} «${names.join("», «")}».` : "";
        return el("p", { class: "invoice-error", text: `Dette dokumentet er lest inn før.${where} Ingenting ble endret. Skal det på en annen post, slett fakturaen der (× under Fakturaer på posten) og les det inn igjen.` });
      })());
    save.hidden = true;
    return;
  }

  const fresh = plan.lines.some((l) => !l.match);
  // A bill whose invoices come from someone else (one operator's, not this one's)
  // is another subscription: «Ny regning» unless chosen by hand
  const otherSender = (itemId) => {
    const own = visibleInvoices().filter((r) => r.item_id === itemId);
    return own.length > 0 && !own.some((r) => r.creditor === plan.creditor);
  };
  const suggested = data.item && !otherSender(data.item) ? data.item : "";
  const select = el("select", { id: "invoiceItem" },
    el("option", { value: "", text: "Ny regning …" }),
    ...invoiceItems().map((it) => el("option", { value: it.id, text: it.name, selected: it.id === suggested })));
  const edits = plan.lines.map((l) => ({ ym: l.ym, amount: l.amount }));
  const effect = el("div", { class: "invoice-effect" });
  const warn = el("p", { class: "invoice-warn" });

  const amountInputs = [];
  const lineRows = plan.lines.map((l, i) => {
    const label = [l.invoice_no ? `Faktura ${l.invoice_no}` : plan.lines.length > 1 ? "Uten fakturanummer" : "Fakturaen",
      l.period_start ? `${shortDate(l.period_start).replace(/^\S+ /, "")}–${l.period_end ? `${shortDate(l.period_end).replace(/^\S+ /, "")} ${l.period_end.slice(0, 4)}` : ""}` : ""]
      .filter(Boolean).join(" · ");
    const head = el("div", { class: "invoice-line-head" }, el("b", { text: label }),
      l.due ? el("span", { class: "muted" }, " forfall ", dueText(l.due, today)) : null);
    if (l.match) {
      const on = l.match.parts.map((r) => `${Store.item(r.item_id)?.name || "en post"}${l.match.parts.length > 1 ? ` ${kr(r.amount)}` : ""}`).join(", ");
      return el("div", { class: "invoice-line is-known" }, head,
        el("div", { class: "invoice-line-known" }, el("span", { class: "invoice-known", text: "Finnes fra før" }),
          ` ${kr(l.match.amount)} på ${on}, ${monthYear(l.match.ym)}`, paidText(l.match)));
    }
    const month = el("input", { type: "month", value: l.ym, "aria-label": "Måned" });
    const amount = el("input", { type: "text", inputmode: "numeric", value: String(l.amount), "aria-label": "Beløp" });
    month.addEventListener("input", () => { edits[i].ym = month.value || l.ym; update(); });
    amount.addEventListener("input", () => { edits[i].amount = parseAmount(amount.value); update(); });
    amountInputs[i] = amount;
    return el("div", { class: "invoice-line" }, head, el("div", { class: "invoice-line-edit" }, month, amount, el("span", { text: "kr" })));
  });

  // One invoice over several bills (insurances): a bill per part, as Claude suggested
  const split = plan.lines.length === 1 && !plan.lines[0].match && plan.lines[0].parts;
  let partRows = [];
  if (split) {
    edits[0].parts = split.map((p) => ({ text: p.text, amount: p.amount, item: p.item || "new", name: shortBillName(p.text || data.sender) }));
    partRows = edits[0].parts.map((p) => {
      const pick = el("select", { "aria-label": `Post for ${p.text || "delen"}` },
        ...invoiceItems().map((it) => el("option", { value: it.id, text: it.name, selected: it.id === p.item })),
        el("option", { value: "new", text: "Ny regning …", selected: p.item === "new" }));
      const amount = el("input", { type: "text", inputmode: "numeric", value: String(p.amount), "aria-label": `Beløp for ${p.text || "delen"}` });
      const name = el("input", { type: "text", class: "invoice-new-name", value: p.name, placeholder: "Navn på den nye posten",
        "aria-label": `Navn på ny post for ${p.text || "delen"}`, hidden: p.item !== "new" });
      pick.addEventListener("change", () => { p.item = pick.value; name.hidden = p.item !== "new"; update(); });
      amount.addEventListener("input", () => { p.amount = parseAmount(amount.value); update(); });
      name.addEventListener("input", () => { p.name = name.value; });
      return el("div", { class: "invoice-part" }, el("span", { class: "invoice-part-text", text: p.text || "Uten navn" }), pick,
        el("span", { class: "invoice-part-amount" }, amount, " kr"), name);
    });
  }

  // All or the minimum: the choice becomes the invoice's amount
  const payChoice = minAmount && plan.lines.length === 1 && !plan.lines[0].match && !split ? (() => {
    const pick = (amount) => { edits[0].amount = amount; amountInputs[0].value = String(amount); update(); };
    const option = (value, text, checked) => el("label", { class: "invoice-pay-option" },
      el("input", { type: "radio", name: "invoicePay", value, checked: checked || null, onchange: () => pick(value === "min" ? minAmount : plan.total) }),
      el("span", { text }));
    return el("fieldset", { class: "field invoice-pay" },
      el("legend", { text: "Hva betaler du?" }),
      option("all", `Hele beløpet, ${kr(plan.total)}`, true),
      option("min", `Minstebeløpet, ${kr(minAmount)}`, false));
  })() : null;

  // A new bill: its name (short, editable) and the account it is paid from
  const newName = el("input", { type: "text", id: "invoiceNewName", class: "invoice-new-name", value: shortBillName(data.name || data.sender),
    placeholder: "Navn på den nye posten" });
  const newNameField = el("div", { class: "field" }, el("label", { for: "invoiceNewName", text: "Navn på den nye posten" }), newName);
  const account = el("select", { id: "invoiceAccount" },
    el("option", { value: "", text: "Hovedbrukskontoen" }),
    ...shownAccounts().map((a) => el("option", { value: a.id, text: a.name, selected: a.id === invoiceAccountGuess(data, edits) })));
  const accountField = el("div", { class: "field" }, el("label", { for: "invoiceAccount", text: "Nye poster betales fra" }), account);

  function update() {
    const itemId = select.value;
    const target = Store.item(itemId);
    const sum = plan.lines.reduce((s, l, i) => s + (l.match ? l.match.amount : edits[i].amount || 0), 0);
    const paysMin = payChoice && edits[0].amount === minAmount;
    const bad = edits.some((e, i) => !plan.lines[i].match && !(Number.isFinite(e.amount) && e.amount > 0))
      || (split && edits[0].parts.some((p) => !(Number.isFinite(p.amount) && p.amount >= 0)));
    const partSum = split ? edits[0].parts.reduce((s, p) => s + (p.amount || 0), 0) : 0;
    const mixed = !split && fresh && target && otherSender(target.id);
    warn.textContent = bad ? "Et beløp er ikke et tall."
      : mixed ? `${target.name} får fakturaer fra en annen avsender enn ${data.sender || "denne"}. Er dette et annet abonnement, velg «Ny regning …».`
      : sum !== plan.total && !paysMin ? `Linjene blir ${kr(sum)}, men totalen er ${kr(plan.total)}. Sjekk beløpene mot fakturaen.`
      : split && partSum !== edits[0].amount ? `Delene blir ${kr(partSum)}, men fakturaen er ${kr(edits[0].amount)}. Forskjellen føres på den første.` : "";
    warn.hidden = !warn.textContent;
    save.disabled = bad;
    save.textContent = fresh ? "Lagre" : "Oppdater";
    const makesNew = split ? edits[0].parts.some((p) => p.item === "new") : fresh && !target;
    newNameField.hidden = split || !makesNew;
    accountField.hidden = !makesNew;
    if (split) {
      const ym = edits[0].ym;
      const news = edits[0].parts.filter((p) => p.item === "new").length;
      effect.replaceChildren(el("p", { class: "hint", text: `Hver post får sin del som beløp for ${monthYear(ym)}, og fakturaen kobles til én bankbetaling på hele summen.${news ? ` «Ny regning» lager ${news === 1 ? "en ny post" : `${news} nye poster`}.` : ""}${data.autopay ? " Postene merkes med autotrekk." : ""}` }));
      return;
    }
    if (!fresh) {
      effect.replaceChildren(el("p", { class: "hint", text: "Alle fakturaene finnes fra før, så ingen nye beløp føres. «Oppdater» fyller inn det som manglet på dem (fakturanummer, periode, forfall)." }));
      return;
    }
    if (!target) {
      const first = plan.lines.find((l) => !l.match);
      const amount = edits[plan.lines.indexOf(first)]?.amount ?? first.amount;
      effect.replaceChildren(el("p", { class: "hint", text: `Lager en ny regning, ${newName.value.trim() || shortBillName(data.name || data.sender) || "Regning"}, på ${kr(amount)} i måneden${first.due ? ` med trekk den ${Number(first.due.slice(8))}.` : ""}, og fører fakturaene på den. Du ser over regningen etterpå.` }));
      return;
    }
    // What each month of the bill becomes: the sum of its invoices
    const stored = (r) => (typeof sealInvoiceIds === "function" ? sealInvoiceIds(r).id : r.id);
    const rows = invoiceRows(plan, itemId, edits).filter((r) => !Store.invoices().some((x) => x.id === r.id || x.id === stored(r)));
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
  newName.addEventListener("input", update);

  body.replaceChildren(...[
    el("div", { class: "invoice-head" }, thumb, summary),
    el("div", { class: "invoice-lines" }, ...lineRows),
    payChoice,
    warn,
    split ? el("h3", { class: "settings-sub", text: "Fordeling på postene" }) : null,
    ...partRows,
    fresh && !split ? el("div", { class: `field${unsure("item") ? " is-unsure" : ""}` }, el("label", { for: "invoiceItem", text: "Før på" }), select,
      unsure("item") ? el("span", { class: "invoice-unsure", text: "Claude var usikker på posten" }) : null) : null,
    fresh ? newNameField : null,
    fresh ? accountField : null,
    effect].filter(Boolean));
  update();
  save.hidden = false;
  save.onclick = () => storeInvoice(plan, data, select.value, edits, { name: newName.value.trim(), accountId: account.value || null });
}

// A new bill for an invoice (or one part of it)
function newInvoiceBill(name, category, amount, due, autopay, accountId = null) {
  return Store.saveItem({ kind: "expense", name: name || "Regning", category: category || "",
    type: "fixed", mode: "bill", frequency: 1, amount, due_day: due ? Number(due.slice(8)) : null,
    pay_method: autopay ? "autotrekk" : "efaktura", person_id: defaultPerson(), sort: Store.items().length,
    ...(accountId ? { account_id: accountId } : {}) });
}

// A short name for a bill from an invoice line: «Bilforsikring AB12345 inkl.
// trafikkforsikringsavgift» → «Bilforsikring». Policy numbers and «inkl. …»
// go; what is left is the name.
function shortBillName(text) {
  const full = String(text || "").replace(/\s+/g, " ").trim();
  const cut = full.split(/\s+(?:inkl\.?|inklusive|inkludert|med|for perioden|periode)\s/i)[0];
  const words = cut.split(" ").filter((w) => !/\d/.test(w) && !/^[-–:·,]$/.test(w));
  const name = words.join(" ").replace(/[\s,:–-]+$/, "").trim();
  return name ? name[0].toUpperCase() + name.slice(1) : full;
}

// The account new bills from an invoice are most likely paid from: the account
// of a bill of the same sender's other parts, else of a bill in the same
// category (insurance with insurance)
function invoiceAccountGuess(data, edits) {
  const known = (edits[0]?.parts || []).map((p) => Store.item(p.item)).filter(Boolean);
  const same = known.concat(data.category ? invoiceItems().filter((it) => it.category === data.category) : []);
  return same.map((it) => it.account_id).find((id) => id && Store.accounts().some((a) => a.id === id)) || "";
}

// The category for a new bill of one part: the invoice's, else that of a bill another part goes on
function partCategory(category, parts) {
  return category || parts.map((p) => Store.item(p.item)?.category).find(Boolean) || "";
}

// Bills of an invoice drawn automatically: «Autotrekk», unless they say otherwise
function markAutopay(rows) {
  for (const id of new Set(rows.filter((r) => r.autopay).map((r) => r.item_id))) {
    const it = Store.item(id);
    if (it && !it.pay_method) Store.saveItem({ ...it, pay_method: "autotrekk" });
  }
}

function storeInvoice(plan, data, itemId, edits, fresh_ = {}) {
  const { name: newName = "", accountId = null } = fresh_;
  invoiceDialog().close();
  const created = [];
  let rows = [];
  const known = new Set(Store.invoices().map((r) => r.id));
  Store.batch(plan.status === "update" ? "Oppdaterte fakturaer" : "Faktura", () => {
    const fresh = plan.lines.find((l) => !l.match);
    if (fresh?.parts && edits[0]?.parts) {
      // A new bill for each part set to «Ny regning», in the category of the others
      const category = partCategory(data.category, edits[0].parts);
      edits = [{ ...edits[0], parts: edits[0].parts.map((p) => {
        if (p.item !== "new") return p;
        const id = newInvoiceBill((p.name || "").trim() || shortBillName(p.text || data.sender), category, p.amount, fresh.due, data.autopay, accountId);
        created.push(id);
        return { ...p, item: id };
      }) }];
      itemId = edits[0].parts[0].item;
    } else if (fresh && !Store.item(itemId)) {
      // The amount as edited in the dialog (the minimum of a credit card bill, say)
      const amount = edits[plan.lines.indexOf(fresh)]?.amount || fresh.amount;
      itemId = newInvoiceBill(newName || data.name || data.sender, data.category, amount, fresh.due, data.autopay, accountId);
      created.push(itemId);
    }
    rows = invoiceRows(plan, itemId, edits);
    for (const row of rows) Store.saveInvoice(row);
    markAutopay(rows);
    Store.setSetting(`invoicedoc:${plan.fingerprint}`, { date: isoToday() }, "Faktura lest");
    // Payments that came before the invoices may pay them now (the month's amount is worked out when read)
    relinkTransactions();
  });
  render();
  const added = rows.filter((r) => !known.has(r.id));
  const name = Store.item(itemId)?.name || "regningen";
  const month = (r) => MONTH_NAMES[Number(r.ym.slice(5)) - 1];
  showToast(!added.length ? "Fakturaene er oppdatert"
    : added.some((r) => r.doc) ? `Fordelt i ${month(added[0])}: ${added.map((r) => `${Store.item(r.item_id)?.name || "?"} ${kr(r.amount)}`).join(", ")}`
    : `${name}: ${added.map((r) => `${kr(r.amount)} i ${month(r)}`).join(", ")}`, () => undoSteps(1));
  if (created.length === 1) openItemDialog(Store.item(created[0]));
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

// «Gjelder Bilforsikring 1 500 kr, Innbo 700 kr» for an invoice over several bills
function partsText(d) {
  const parts = invoiceParts(d.data);
  return parts ? `Gjelder ${parts.map((p) => `${p.text || "uten navn"} ${kr(p.amount)}`).join(", ")}` : "";
}

function renderPaymentList(docs, errors) {
  const today = isoToday();
  const list = paymentList(docs, visibleInvoices(), Store.allocations(), today);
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
      partsText(d) ? el("p", { class: "muted small", text: partsText(d) }) : null,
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
    const split = g.docs.some((d) => invoiceParts(d.data));
    const select = el("select", {},
      split ? el("option", { value: "split", text: "Fordel som på fakturaen", selected: true }) : null,
      ...items.map((it) => el("option", { value: it.id, text: it.name, selected: !split && it.id === g.item })),
      el("option", { value: "new", text: `Ny regning: ${g.name || "Regning"}`, selected: !split && !g.item }),
      el("option", { value: "", text: "Ikke før på budsjettet" }));
    return { g, select, node: el("div", { class: "field" }, el("label", { text: g.sender || "Ukjent" }), select) };
  });
  body.replaceChildren(...[
    el("div", { class: "pay-total" }, el("span", { text: list.payments.length ? `Skal betales: ${list.payments.length} ${list.payments.length === 1 ? "betaling" : "betalinger"}` : "Ingenting å betale" }),
      el("b", { text: kr(list.total) })),
    overdue.length ? el("p", { class: "invoice-error", text: `${kr(overdue.reduce((s, p) => s + p.amount, 0))} er forfalt eller skal betales snarest. Betal den øverste først.` }) : null,
    ...cards,
    list.auto.length ? el("h3", { class: "settings-sub", text: "Trekkes automatisk" }) : null,
    list.auto.length ? el("ul", { class: "pay-drop" }, ...list.auto.map((p) => el("li", {},
      el("b", { text: `${p.doc.data.sender || "Ukjent"}, ${kr(p.amount)}` }),
      `: AvtaleGiro${isIsoDate(p.doc.data.due) ? `, trekkes ${longDate(p.doc.data.due)}` : ""}. Du trenger ikke gjøre noe.${partsText(p.doc) ? ` ${partsText(p.doc)}.` : ""}`))) : null,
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
      // «Fordel som på fakturaen»: each part on the bill Claude chose, else a new one per part;
      // documents without parts on the creditor's bill
      const split = value === "split";
      let itemId = split ? g.item || "new" : value;
      const partBills = new Map();
      for (const d of [...g.docs].sort((a, b) => docDate(a).localeCompare(docDate(b)))) {
        const plan = planInvoiceImport(d.data, visibleInvoices(), (fp) => !!Store.setting(`invoicedoc:${fp}`), isoToday());
        if (plan.status === "duplicate") continue;
        const first = plan.lines.find((l) => !l.match);
        let edits = [];
        let bill = itemId;
        if (split && first?.parts) {
          edits = [{ parts: first.parts.map((p) => {
            const key = (p.text || "").toLowerCase();
            if (!p.item && !partBills.has(key)) partBills.set(key, newInvoiceBill(p.text || g.name, partCategory(g.category, first.parts), p.amount, first.due, d.data.autopay));
            return { ...p, item: p.item || partBills.get(key) };
          }) }];
          bill = edits[0].parts[0].item;
        } else if (itemId === "new" && first) {
          bill = itemId = newInvoiceBill(g.name, g.category, first.amount, first.due, d.data.autopay);
        }
        if (bill === "new") continue;
        const rows = invoiceRows(plan, bill, edits);
        for (const r of rows) Store.saveInvoice(r);
        markAutopay(rows);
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
