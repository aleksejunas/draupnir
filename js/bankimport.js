// Import of a bank statement (CSV export from SpareBank 1's online bank, but
// the parser finds its columns by their headings, so similar files work too).
// Transactions are matched to items (learned rules first, then item names in
// the text) and become the month's actual amounts. Only the rules are stored,
// never the transactions.

// Bytes -> text: UTF-8, or Windows-1252 for older exports (æøå)
function decodeBankFile(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// CSV with ; , or tab, quoted fields and "" escapes
function parseCsvRows(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = [";", "\t", ","].map((s) => [s, firstLine.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

// "1 234,56" / "-129,00" / "1234.56" -> number
function parseBankAmount(text) {
  let t = String(text || "").replace(/[\s ]|kr/gi, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// "30.11.2026" / "2026-11-30" / "30.11.26" -> "2026-11-30"
function parseBankDate(text) {
  const t = String(text || "").trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/.exec(t);
  if (!m) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

// Columns by heading. Exact names first ("Dato" before "Rentedato").
function findColumns(header) {
  const h = header.map((v) => v.trim().toLowerCase());
  const find = (...patterns) => {
    for (const p of patterns) {
      const i = h.findIndex((v) => (typeof p === "string" ? v === p : p.test(v)));
      if (i >= 0) return i;
    }
    return -1;
  };
  return {
    date: find("dato", "bokført dato", "bokføringsdato", "transaksjonsdato", /dato/),
    text: find("beskrivelse", "tekst", "forklaring", /beskriv|tekst|forklar|mottaker/),
    in: find("inn", "inn på konto", /^inn/),
    out: find("ut", "ut fra konto", /^ut/),
    amount: find("beløp", "belop", "amount", /beløp|belop/),
    from: find("fra konto", "fra kontonummer", /^fra ?konto/),
    to: find("til konto", "til kontonummer", /^til ?konto/),
  };
}

const digitsOf = (t) => String(t || "").replace(/\D/g, "");

// -> [{ date, text, amount, from, to }] with amount in whole kr, negative =
// money out; from/to are account numbers when the file has those columns
function parseBankCsv(text) {
  const rows = parseCsvRows(text);
  const headerIndex = rows.findIndex((r) => {
    const c = findColumns(r);
    return c.date >= 0 && c.text >= 0 && (c.amount >= 0 || c.in >= 0 || c.out >= 0);
  });
  if (headerIndex < 0) {
    throw new Error("Fant ikke kolonnene for dato, beskrivelse og beløp. Er dette en CSV-fil fra nettbanken?");
  }
  const col = findColumns(rows[headerIndex]);
  const out = [];
  for (const r of rows.slice(headerIndex + 1)) {
    const date = parseBankDate(r[col.date]);
    if (!date) continue;
    let amount = null;
    if (col.amount >= 0) amount = parseBankAmount(r[col.amount]);
    if (amount === null) {
      const inn = col.in >= 0 ? parseBankAmount(r[col.in]) : null;
      const ut = col.out >= 0 ? parseBankAmount(r[col.out]) : null;
      if (inn) amount = Math.abs(inn);
      else if (ut) amount = -Math.abs(ut);
    }
    if (!amount) continue;
    out.push({ date, text: (r[col.text] || "").trim(), amount: Math.round(amount),
      from: col.from >= 0 ? digitsOf(r[col.from]) : "", to: col.to >= 0 ? digitsOf(r[col.to]) : "" });
  }
  return out;
}

// The account a statement is from: the number on most of its rows
function statementAccountNumber(txs) {
  const counts = new Map();
  for (const t of txs) {
    for (const n of new Set([t.from, t.to])) if (n && n.length === 11) counts.set(n, (counts.get(n) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

// A transfer to or from another of our own accounts: not income, not a bill
function isOwnTransfer(tx, ownNumbers, statementNumber) {
  const other = tx.amount > 0 ? tx.from : tx.to;
  if (other && other !== statementNumber && ownNumbers.has(other)) return true;
  return isRevolutTopUp(tx, statementNumber);
}

// Money put on our own Revolut with the card ("*3270 17.12 NOK 900.00
// Revolut**4789*"), when a Revolut account is in the app: what is bought
// with it comes from Revolut, so it would count twice
function isRevolutTopUp(tx, statementNumber = "") {
  if (!(tx.amount < 0) || !/^revolut\b/i.test(cardText(tx.text))) return false;
  if (typeof Store === "undefined") return false;
  return Store.accounts().some((a) => (!statementNumber || (a.number || "") !== statementNumber)
    && (/revolut/i.test(a.name || "") || Store.setting(`bankfeed:${a.id}`)?.provider === "eb"));
}

// Money that comes back every month from the same sender, on about the same
// day: income (≥ 1 000 kr, ±10 %) or a bill/subscription (once a month,
// ±25 %, «variable» if it moves). [{ key, name, day, amount, months, variable }]
function recurringTransactions(rows, kind, items = []) {
  const income = kind === "income";
  const groups = new Map();
  for (const r of rows) {
    if ((income ? r.tx.amount <= 0 : r.tx.amount >= 0) || r.internal || r.micro || r.logged || r.itemId) continue; // itemId: already known
    const key = bankPattern(r.tx.text);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, new Map());
    const byMonth = groups.get(key);
    const ym = r.tx.date.slice(0, 7);
    if (!byMonth.has(ym)) byMonth.set(ym, []);
    byMonth.get(ym).push(r.tx);
  }
  const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const tolerance = income ? 0.1 : 0.25;
  const out = [];
  for (const [key, byMonth] of groups) {
    if (byMonth.size < 2) continue;
    // A bill comes once a month; a shop you visit often is not one
    if (!income && [...byMonth.values()].some((txs) => txs.length > 1)) continue;
    const list = [...byMonth.values()].map((txs) => txs.reduce((m, t) => (Math.abs(t.amount) > Math.abs(m.amount) ? t : m)));
    const days = list.map((t) => Number(t.date.slice(8)));
    const amounts = list.map((t) => Math.abs(t.amount));
    const day = median(days);
    const amount = median(amounts);
    if (amount < (income ? 1000 : 30)) continue; // refunds and small transfers are not a payday
    if (days.some((d) => Math.abs(d - day) > 3) || amounts.some((x) => Math.abs(x - amount) > amount * tolerance)) continue;
    // An item like it exists already
    if (items.some((it) => Math.abs(amountAt(it, todayYm()) - amount) <= amount * tolerance && (!it.due_day || Math.abs(it.due_day - day) <= 3))) continue;
    // The bank's own text without dates and numbers: «Lønn ACME AS»
    const name = list.at(-1).text.replace(/\bdato\s*[\d.]+/gi, " ").replace(/\b(varekjøp|visa|avtalegiro|nettgiro|efaktura|e-faktura)\b/gi, " ")
      .replace(/[\d*#:/,]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) || key;
    out.push({ key, name, day, amount, months: byMonth.size, variable: amounts.some((x) => Math.abs(x - amount) > amount * 0.02) });
  }
  return out.sort((x, y) => y.amount - x.amount);
}
const recurringIncome = (rows, items) => recurringTransactions(rows, "income", items);

// A category for a bill from its name, like the ready-made items
function guessBillCategory(name) {
  const n = (name || "").toLowerCase();
  if (/netflix|hbo|max\b|disney|spotify|viaplay|tv ?2|youtube|apple|google|icloud|microsoft|adobe|storytel|abonnement|patreon/.test(n)) return "Abonnement";
  if (/forsikring|gjensidige|\bif\b|tryg|fremtind|storebrand|frende|codan/.test(n)) return "Forsikring";
  if (/telia|telenor|\bice\b|talkmore|onecall|mycall|chili|mobil/.test(n)) return "Kommunikasjon";
  if (/strøm|fjordkraft|tibber|elvia|hafslund|nett\b|altibox|internett|husleie|felleskost|kommune/.test(n)) return "Bolig";
  if (/sats|evo|trening|fresh fitness|3t/.test(n)) return "Abonnement";
  return "Faste utgifter";
}

// The stable part of a transaction text, used as a learned rule:
// "Varekjøp NETFLIX.COM 866-579 dato 03.11" -> "netflix.com"
// The id of a bank transaction of a bill or income: the same from the bank
// feed and a CSV file of the same account
// Stored ids keep the first way of reading the text (bankIdPattern), so a
// transaction already stored is not taken again under a new id
function bankTxId(date, amount, text) {
  return `${date}:${amount}:${bankIdPattern(text)}`;
}

function textWords(text) {
  return String(text || "").toLowerCase()
    .replace(/\b(varekjøp|visa|vipps\*?|nettgiro|avtalegiro|efaktura|e-faktura|overføring|betaling|kortkjøp|reservert|til|fra)\b/g, " ")
    .replace(/\bdato\s*[\d.]+/g, " ")
    .replace(/[\d*#:/,-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ");
}
function bankIdPattern(text) {
  return textWords(text).slice(0, 3).join(" ");
}

// SpareBank 1 sometimes gives the raw card line instead of the merchant:
// "*3270 10.12 NOK 181.40 REMA 1000 GRORUD Kurs: 1.0000" -> "REMA 1000 GRORUD"
const CARD_LINE = /^\*?\d{4}\s+\d{2}\.\d{2}\s+[A-Z]{3}\s+[\d.,]+\s+/;
function cardText(text) {
  const t = String(text || "").trim();
  if (!CARD_LINE.test(t)) return t;
  return t.replace(CARD_LINE, "").replace(/\s+(Kurs:\s*)?\d+[.,]\d{4}\s*$/i, "").trim() || t;
}
const isCardLine = (text) => CARD_LINE.test(String(text || "").trim());

// The rule for a text: words only, without the card line around the merchant
function bankPattern(text) {
  return textWords(cardText(text)).filter((w) => /\p{L}/u.test(w)).slice(0, 3).join(" ");
}

// A rule made from the card line alone (". nok ." before v177): it sent every
// such purchase to the same item
function isEmptyBankRule(pattern) {
  if (/^(butikk|vare|merke):/.test(pattern)) return false;
  const words = pattern.replace(/@konto:.*$/, "").split(" ").filter((w) => /\p{L}/u.test(w));
  return words.every((w) => w === "nok" || w === "kurs");
}

// Best item for a transaction: a learned rule, else an item name in the text
// The learned rule for a transaction: the one for its account first (the same
// payee can be paid for different things from different accounts), else the
// general one, unless its item is paid from another account
function ruleItemFor(tx, items, rules, accountId = "") {
  const pattern = bankPattern(tx.text);
  if (!pattern) return null;
  const find = (id) => { const r = rules.find((x) => x.id === id); return r && items.find((it) => it.id === r.item_id); };
  const own = accountId && find(accountRulePattern(pattern, accountId));
  if (own && itemFitsTx(own, tx)) return own;
  const general = find(pattern);
  if (!general || !itemFitsTx(general, tx)) return null;
  return accountId && general.account_id && general.account_id !== accountId ? null : general;
}
const accountRulePattern = (pattern, accountId) => `${pattern}@konto:${accountId}`;
// Learn a choice: for the account it was made on, and in general
function learnImportRule(tx, itemId, accountId, person) {
  const pattern = bankPattern(tx.text);
  if (!itemId || itemId.startsWith("adv:") || !pattern) return;
  if (accountId) Store.setImportRule(accountRulePattern(pattern, accountId), itemId, person);
  Store.setImportRule(pattern, itemId, person);
}

function suggestItem(tx, items, rules, accountId = "") {
  const kind = tx.amount > 0 ? "income" : "expense";
  const candidates = items.filter((it) => it.kind === kind);
  const ruled = ruleItemFor(tx, items, rules, accountId);
  if (ruled) return ruled.id;
  const lower = tx.text.toLowerCase();
  const byName = candidates
    .filter((it) => it.name.length >= 3 && lower.includes(it.name.toLowerCase().replace(/\+$/, "")))
    .sort((a, b) => b.name.length - a.name.length)[0];
  return byName ? byName.id : "";
}

// Sum the chosen transactions per item and month (per payment day for
// weekly/biweekly items) and store them as actual amounts in one undo step
// `opts.accountId`: the account the statement is from. Purchases are logged
// on it, `opts.moves` (item ids) get it as their account, and a missing
// account number (`opts.number`) is saved on it. `opts.balance` is the balance
// after the last transaction, saved as the account's balance on that date.
function applyBankImport(choices, opts = {}) {
  const sums = new Map(); // key -> { item, ym, day, sum }: payments of weekly/biweekly items
  const asPurchases = []; // transactions on items that are tracked purchase by purchase
  const asTransactions = []; // bills and income: stored, the month's amount is worked out from them (amounts.js)
  for (const { tx, itemId, advanceName } of choices) {
    // Money given to someone who shops for you, or back from them (advance.js)
    if (itemId?.startsWith("adv:")) {
      linkAdvanceTx(itemId === "adv:new" ? "new" : itemId.slice(4), tx, bankTxId(tx.date, tx.amount, tx.text), opts.accountId, advanceName || "");
      continue;
    }
    if (!itemId) continue;
    const item = Store.item(itemId);
    if (!item) continue;
    const ym = tx.date.slice(0, 7);
    // Spending items are the sum of their purchases, so the transaction becomes one more purchase
    if (item.kind === "expense" && itemMode(item) === "spending" && !item.interval_days) {
      asPurchases.push({ tx, item });
      continue;
    }
    if (!(item.interval_days && item.anchor_date)) {
      asTransactions.push({ tx, item });
      continue;
    }
    // Nearest payment day in that month
    const days = paymentDays(item, ym);
    const d = Number(tx.date.slice(8));
    const day = days.length ? days.reduce((best, x) => (Math.abs(x - d) < Math.abs(best - d) ? x : best)) : null;
    const key = `${itemId}|${ym}|${day}`;
    if (!sums.has(key)) sums.set(key, { item, ym, day, sum: 0 });
    sums.get(key).sum += item.kind === "expense" ? -tx.amount : tx.amount;
  }
  Store.batch(opts.label || `Import fra banken (${choices.filter((c) => c.itemId).length} transaksjoner)`, () => {
    const account = opts.accountId && Store.accounts().find((a) => a.id === opts.accountId);
    if (account && opts.number && !account.number) Store.saveAccount({ ...account, number: opts.number });
    // New prices on fixed items, from the month the statement shows them
    for (const { itemId, fromYm, amount } of opts.prices || []) {
      if (Store.item(itemId)) Store.setPriceChange(itemId, fromYm, amount);
    }
    for (const id of opts.moves || []) {
      const item = Store.item(id);
      if (item && account) Store.saveItem({ ...item, account_id: account.id });
    }
    for (const { item, ym, day, sum } of sums.values()) {
      if (day) Store.setPayment(item.id, payDate(ym, day), sum);
      else Store.setActual(item.id, ym, sum);
    }
    // A payment that pays invoices exactly is linked to them (invoice.js)
    const kids = typeof invoiceKids === "function" ? invoiceKids() : new Set();
    for (const { tx, item } of asTransactions) {
      const id = Store.saveTransaction({ id: bankTxId(tx.date, tx.amount, tx.text), date: tx.date, item_id: item.id, amount: tx.amount,
        account_id: opts.accountId || null, text: tx.text,
        counterparty: tx.counterparty || (typeof txCounterparty === "function" ? txCounterparty(tx) : null),
        kid: tx.kid || (typeof txKid === "function" ? txKid(tx, kids) : null) });
      if (typeof autoLinkTx === "function") autoLinkTx(id);
    }
    for (const { tx, item } of asPurchases) {
      // Same id on a second import of the same file, so nothing is counted twice
      const id = `bank:${tx.date}:${tx.amount}:${bankIdPattern(tx.text)}`;
      Store.saveReceipt(id, [{ id, date: tx.date, store: cardText(tx.text).slice(0, 60), item_id: item.id,
        amount: -tx.amount, source: "bank", account_id: opts.accountId || null, private_person: opts.privatePerson || null }], "Kjøp fra banken");
    }
    if (account && Number.isFinite(opts.balance)) {
      const date = choices.map((c) => c.tx.date).sort().at(-1);
      const old = Store.setting(`balance:${account.id}`);
      // Never replace a newer balance typed in by hand
      if (date && !(old && old.date > date)) {
        // `at` after the purchases above: those on the last day are in the balance
        Store.setSetting(`balance:${account.id}`, { amount: Math.round(opts.balance), date, at: Store.stamp() }, `Saldo på ${account.name}`);
      }
    }
    for (const { tx, itemId } of choices) learnImportRule(tx, itemId, opts.accountId || "", opts.privatePerson || null);
    // For the import reminder and the month close. csvUpto: how far a file
    // reached, where the bank feed starts on accounts linked later (bank.js);
    // the feed itself doesn't move it, or a later account would miss the month.
    // csvDate: when a file was last imported, for the reminder
    const upto = choices.map((c) => c.tx.date).sort().at(-1);
    const prev = Store.setting("last_import");
    const max = (a, b) => (a && a > b ? a : b);
    if (upto) Store.setSetting("last_import", { date: isoToday(), upto: max(prev?.upto, upto),
      csvUpto: opts.feed ? prev?.csvUpto || null : max(prev?.csvUpto, upto),
      csvDate: opts.feed ? prev?.csvDate || null : isoToday() });
    // Earmarked money that came in: its rest into its goal (app.js)
    if (typeof fillRestGoals === "function") fillRestGoals();
  });
  return sums.size + asPurchases.length + asTransactions.length;
}

// ---- Claude: items for the transactions no rule knows ----

const IMPORT_AI_BATCH = 150;

// Text only (date, text, amount), never account numbers. Returns
// Map(row -> { itemId, suggest }) for the rows given
async function suggestImportItemsAi(rows) {
  const items = Store.items().filter((it) => !it.members && !isHiddenPrivate(it));
  const keyOf = new Map(items.map((it, i) => [it.id, `p${i + 1}`]));
  const idOf = new Map(items.map((it, i) => [`p${i + 1}`, it.id]));
  const from = Store.accounts().find((a) => a.id === importAccount.id);
  const list = items.map((it) => {
    const acc = accountOf(it) && Store.accounts().find((a) => a.id === accountOf(it));
    const amount = it.type === "fixed" ? Math.round(averageMonthly(it)) : 0;
    return `${keyOf.get(it.id)}: ${it.name}${it.category ? ` (${it.category})` : ""} – ${it.kind === "income" ? "inntekt" : itemMode(it) === "bill" ? "regning/abonnement" : "forbruk"}${amount ? `, ca. ${amount} kr/mnd` : ""}${acc ? `, betales fra «${acc.name}»` : ""}`;
  });
  const system = [
    "Du får transaksjoner fra en norsk kontoutskrift, nummerert, og budsjettpostene til en husholdning.",
    "Velg posten hver transaksjon hører til ut fra hva den er: butikk, firma eller tjeneste. Negative beløp er utgifter og kan bare få utgiftsposter (forbruk eller regning/abonnement). Positive beløp er inntekter og kan bare få inntektsposter.",
    "Matbutikker (Rema, Kiwi, Coop, Meny, Bunnpris, Joker, Spar, Oda) er mat. Bensinstasjoner er drivstoff/bil hvis en slik post finnes. Strømmetjenester og apper er abonnement.",
    "Velg bare en post når du er rimelig sikker. Ellers: item er tom streng, og foreslå en ny post i new_item (kort norsk navn og kategori), eller la new_item.name være tom hvis det er en overføring, Vipps til en person eller noe uklart.",
    ...(from ? [`Utskriften er fra kontoen «${from.name}». Navnene på kontoene sier ofte hva de brukes til. En post som betales fra en annen konto, passer sjelden, særlig når beløpet er langt fra postens vanlige beløp: samme mottaker (for eksempel en bank) kan få betalinger for ulike ting fra ulike kontoer. Velg da heller ingen post.`] : []),
    "", "Poster:", ...list,
  ].join("\n");
  const schema = { type: "object", additionalProperties: false, required: ["rows"], properties: { rows: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["n", "item", "new_item"],
    properties: { n: { type: "integer" }, item: { type: "string", enum: [...idOf.keys(), ""] },
      new_item: { type: "object", additionalProperties: false, required: ["name", "category"],
        properties: { name: { type: "string" }, category: { type: "string" } } } } } } } };
  const { Anthropic, client } = await receiptClient();
  const out = new Map();
  for (let start = 0; start < rows.length; start += IMPORT_AI_BATCH) {
    const batch = rows.slice(start, start + IMPORT_AI_BATCH);
    let response;
    try {
      response = await client.messages.create({
        model: RECEIPT_MODEL, max_tokens: 8000, system,
        output_config: { effort: "low", format: { type: "json_schema", schema } },
        messages: [{ role: "user", content: batch.map((r, i) => `${i + 1}. ${r.tx.date} · ${r.tx.text} · ${r.tx.amount} kr`).join("\n") }],
      });
    } catch (e) {
      throw asReceiptError(e, Anthropic);
    }
    if (response.stop_reason === "refusal") throw new ReceiptError("Claude ville ikke foreslå poster.");
    if (response.stop_reason === "max_tokens") throw new ReceiptError("Svaret ble for langt. Prøv igjen.", true);
    let data;
    try { data = JSON.parse(response.content.find((b) => b.type === "text")?.text); } catch { throw new ReceiptError("Svaret fra Claude kunne ikke leses. Prøv igjen.", true); }
    for (const x of data.rows || []) {
      const r = Number.isInteger(x.n) && batch[x.n - 1];
      if (!r) continue;
      const item = idOf.has(x.item) && Store.item(idOf.get(x.item));
      // The kind has to match the sign, whatever the model said
      const itemId = item && item.kind === (r.tx.amount > 0 ? "income" : "expense") ? item.id : "";
      const suggest = !itemId && x.new_item?.name?.trim() ? { name: x.new_item.name.trim(), category: (x.new_item.category || "").trim() } : null;
      out.set(r, { itemId, suggest });
    }
  }
  return out;
}

let importAiState = { status: "", error: "", count: 0 }; // "", "reading", "done", "error"

async function runImportAi() {
  const rows = importRows.filter((r) => !r.itemId && !r.logged && !r.micro && !r.internal);
  if (!rows.length) return;
  importAiState = { status: "reading", error: "", count: 0 };
  renderBankImport();
  try {
    const found = await suggestImportItemsAi(rows);
    let count = 0;
    for (const [r, x] of found) {
      if (r.itemId) continue; // chosen by hand meanwhile
      if (x.itemId) { r.itemId = x.itemId; r.ai = true; count++; } else if (x.suggest) r.suggest = x.suggest;
    }
    importAiState = { status: "done", error: "", count };
  } catch (e) {
    importAiState = { status: "error", error: e instanceof ReceiptError ? e.message : "Fikk ikke kontakt med Claude. Prøv igjen.", count: 0 };
    if (!(e instanceof ReceiptError)) console.warn("import ai", e);
  }
  if (document.getElementById("importDialog").open) renderBankImport();
}

function importAiBox(rest) {
  if (typeof receiptApiKey !== "function") return null;
  const s = importAiState;
  if (!rest.length && s.status !== "done") return null;
  if (!receiptApiKey()) {
    return el("p", { class: "muted small", text: "Med en API-nøkkel (Oppsett → Lese kvitteringer) kan Claude foreslå poster for transaksjonene appen ikke kjenner." });
  }
  return el("div", { class: "import-ai" },
    s.status === "reading" ? el("span", { class: "receipt-status reading", text: `Claude ser på ${rest.length} transaksjoner …` })
      : s.status === "done" ? null : el("button", { type: "button", class: "btn-ghost small-btn", disabled: !rest.length || null,
        text: `✨ La Claude foreslå poster for ${rest.length} ${rest.length === 1 ? "transaksjon" : "transaksjoner"}`, onclick: runImportAi }),
    s.status === "done" ? el("span", { class: "muted small", text: s.count ? `${s.count} fikk forslag – se over før du importerer.` : "Claude fant ingen poster som passet." }) : null,
    s.status === "error" ? el("span", { class: "receipt-status error", text: s.error }) : null);
}

// ---- UI ----

let importRows = [];
let importAccount = { number: "", id: "", balance: "" }; // the account the statement is from
const importMoves = new Map(); // item id -> ticked: bills to move to that account
const importPriceTicks = new Map(); // item id -> ticked: price changes to save
const importRecurringAdded = new Map(); // "kind:sender key" -> { id, s, kind }: items added from this import

// Several files at once (one per account): one dialog per file, in turn.
// Each applied file is its own undo step; the last toast undoes them all.
let importBatch = null; // { files, at, applied, amounts, balances, skipped: [], failed: [] }
let importFileName = "";
let importFeed = null; // { accountId }: the rows are bank transactions waiting for approval (bank.js)

function openBankImports(files) {
  importBatch = { files: [...files], at: 0, applied: 0, amounts: 0, balances: 0, skipped: [], failed: [] };
  nextBankImport();
}

async function nextBankImport() {
  const b = importBatch;
  while (b && b.at < b.files.length) {
    const file = b.files[b.at++];
    if (await openBankImport(file)) return;
  }
  finishBankImports();
}

function finishBankImports() {
  const b = importBatch;
  importBatch = null;
  if (!b || b.files.length < 2) return;
  const parts = [`${b.amounts} beløp oppdatert`];
  if (b.balances) parts.push(`${b.balances} ${b.balances === 1 ? "saldo" : "saldoer"} lagret`);
  if (b.skipped.length) parts.push(`hoppet over ${b.skipped.join(", ")}`);
  if (b.failed.length) parts.push(`kunne ikke lese ${b.failed.join(", ")}`);
  const head = `Importert ${b.applied} av ${b.files.length} filer`;
  showToast(`${head}: ${parts.join(" · ")}`, b.applied ? () => undoSteps(b.applied) : undefined);
  render();
}

// A file that can't be read: said straight away alone, collected in a batch
function importFileFailed(file, message) {
  if (importBatch?.files.length > 1) importBatch.failed.push(file.name);
  else alert(message);
  return false;
}

async function openBankImport(file) {
  let txs;
  try {
    txs = parseBankCsv(decodeBankFile(new Uint8Array(await file.arrayBuffer())));
  } catch (e) {
    return importFileFailed(file, e.message);
  }
  if (!txs.length) return importFileFailed(file, "Fant ingen transaksjoner i filen.");
  importFileName = file.name || "";
  importFeed = null;
  openImportTxs(txs);
  return true;
}

// The dialog for a list of transactions. `accountId`: the account they are
// from, when that is known (the bank feed)
function openImportTxs(txs, accountId = "") {
  const items = choosableItems();
  const rules = Store.importRules();
  const used = new Set();
  const known = accountId && Store.accounts().find((a) => a.id === accountId);
  const number = known ? known.number || "" : statementAccountNumber(txs);
  const own = new Set(Store.accounts().map((a) => a.number).filter(Boolean));
  importAccount = { number, id: known ? known.id : (number && Store.accounts().find((a) => a.number === number)?.id) || "", balance: "" };
  importMoves.clear();
  importAiState = { status: "", error: "", count: 0 };
  importPriceTicks.clear();
  importRecurringAdded.clear();
  if (typeof microJustSet !== "undefined") microJustSet = false;
  const advances = typeof openAdvances === "function" ? openAdvances() : [];
  importRows = txs.map((tx) => {
    if (typeof isMicroSaveTx === "function" && isMicroSaveTx(tx)) return { tx, micro: true, logged: null, itemId: "" };
    if (isOwnTransfer(tx, own, number)) return { tx, internal: true, logged: null, itemId: "" };
    // An open advance it fits, or someone who has had one before
    const advance = advances.length ? advanceForTx(tx, advances) : null;
    if (advance) return { tx, logged: null, itemId: `adv:${advance.id}` };
    const earlier = tx.amount < 0 && typeof advanceNameFor === "function" ? advanceNameFor(tx) : "";
    if (earlier) {
      // More money to someone whose card is still open (two transfers for one
      // round of shopping) goes on that card, not a new one
      const key = advanceKey(tx);
      const same = advances.find(({ adv }) => adv.counterparty && adv.counterparty === key && Math.abs(daysBetween(adv.date, tx.date)) <= 14);
      if (same) return { tx, logged: null, itemId: `adv:${same.adv.id}` };
      return { tx, logged: null, itemId: "adv:new", advanceName: earlier };
    }
    const logged = typeof matchingPurchase === "function" ? matchingPurchase(tx, used) : null;
    if (logged) used.add(logged.id);
    return { tx, logged, itemId: logged ? "" : suggestItem(tx, items, rules, importAccount.id) };
  });
  renderBankImport();
  document.getElementById("importDialog").showModal();
}

// Someone in the household the money came from or went to, by name in the text
function importPersonOf(tx) {
  const text = String(tx.text || "").toLowerCase();
  return Store.people().find((p) => {
    const first = String(p.name || "").trim().toLowerCase().split(/\s+/)[0];
    return first.length >= 3 && new RegExp(`(^|[^\\p{L}])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u").test(text);
  }) || null;
}

// «Ny post …»: an item made from the row, with name, category and owner.
// Money from someone in the household: «Fra <name>», theirs, kept on this
// account (what it is earmarked for)
function importNewItemBox(r) {
  const income = r.tx.amount > 0;
  const person = importPersonOf(r.tx);
  if (!r.newItem) {
    const words = bankPattern(r.tx.text);
    const fallback = words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
    r.newItem = person
      ? { name: `${income ? "Fra" : "Til"} ${person.name}`, category: income ? "Bidrag" : "Overføring", person_id: person.id }
      : { name: fallback, category: income ? "Annen inntekt" : "", person_id: "" };
  }
  const n = r.newItem;
  // Money in: which bill it pays, if any. From someone in the household:
  // the biggest bill on this account it covers
  const accountId = importAccount.id || importFeed?.accountId || null;
  const bills = income && typeof earmarks === "function"
    ? choosableItems().filter((it) => it.kind === "expense" && itemMode(it) !== "spending") : [];
  if (n.earmark === undefined) {
    const fits = bills.filter((it) => accountOf(it) === accountId && monthly(it) > 0 && monthly(it) <= r.tx.amount)
      .sort((a, b) => monthly(b) - monthly(a));
    n.earmark = person && fits[0] ? fits[0].id : "";
  }
  const field = (key, label, attrs = {}) => el("input", { type: "text", value: n[key] || "", placeholder: label, "aria-label": label,
    oninput: (e) => { n[key] = e.target.value; }, ...attrs });
  return el("div", { class: "import-new-item" },
    field("name", "Navn på posten"),
    field("category", "Kategori"),
    el("select", { "aria-label": "Hvem posten tilhører", onchange: (e) => { n.person_id = e.target.value; } },
      el("option", { value: "", selected: !n.person_id || null, text: "Felles" }),
      ...Store.people().map((p) => el("option", { value: p.id, selected: n.person_id === p.id || null, text: p.name }))),
    bills.length ? (() => {
      const sel = el("select", { "aria-label": "Øremerket til", onchange: (e) => { n.earmark = e.target.value; } },
        el("option", { value: "", text: "Ikke øremerket" }),
        ...itemOptgroups(bills, (it) => `Øremerket ${it.name}`));
      sel.value = n.earmark || "";
      return sel;
    })() : null,
    el("button", { type: "button", class: "btn-primary small-btn", text: "Opprett",
      onclick: () => {
        if (!String(n.name || "").trim()) return;
        const kind = income ? "income" : "expense";
        let id = null;
        Store.batch(`Ny post «${n.name.trim()}»`, () => {
          id = Store.saveItem({ kind, name: n.name.trim(), category: (n.category || "").trim(), type: "variable", frequency: 1,
            amount: Math.round(Math.abs(r.tx.amount)), person_id: n.person_id || null, account_id: accountId });
          if (income && n.earmark) setEarmark(id, n.earmark);
        });
        // The same sender in other rows gets it too
        const pattern = bankPattern(r.tx.text);
        for (const x of importRows) if (x === r || (!x.itemId && pattern && bankPattern(x.tx.text) === pattern && (x.tx.amount > 0) === income)) x.itemId = id;
        delete r.newItem;
        renderBankImport();
      } }));
}

function renderBankImport() {
  const items = choosableItems();
  const refundable = items.filter(refundableItem);
  const options = (kind) => [el("option", { value: "", text: "Ignorer" }), ...itemOptgroups(items.filter((it) => it.kind === kind)),
    // Money in can also be money back on a bill: it lowers that month's cost
    ...(kind === "income" && refundable.length ? [el("optgroup", { label: "Tilbake på en regning" },
      ...refundable.map((it) => el("option", { value: it.id, text: `Tilbake: ${it.name}` })))] : [])];
  const row = (r) => {
    const kind = r.tx.amount > 0 ? "income" : "expense";
    const sel = el("select", { "aria-label": `Post for ${r.tx.text}`,
      onchange: (e) => {
        const was = r.itemId;
        r.itemId = e.target.value; r.ai = false; r.dupIgnored = false;
        if ((was === "adv:new") !== (r.itemId === "adv:new") || (was === "new") !== (r.itemId === "new")) renderBankImport();
        else updateImportSummary();
      } },
    ...options(kind), ...(typeof advanceOptions === "function" ? advanceOptions(kind) : []),
    el("option", { value: "new", text: "Ny post …" }));
    sel.value = r.itemId;
    // Who got the money, for a new advance
    const advName = r.itemId === "adv:new" ? el("input", { type: "text", class: "import-adv-name", placeholder: "Hvem fikk pengene? (f.eks. Sønnen)",
      "aria-label": "Hvem fikk pengene", value: r.advanceName || "", oninput: (e) => { r.advanceName = e.target.value; } }) : null;
    // Claude's idea for a new item, made with one tap (all rows with it get it)
    const suggest = !r.itemId && r.suggest ? el("div", { class: "import-suggest muted small" },
      `Forslag: ${r.suggest.name}${r.suggest.category ? ` (${r.suggest.category})` : ""} `,
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Opprett",
        onclick: () => {
          const kind = r.tx.amount > 0 ? "income" : "expense";
          const same = importRows.filter((x) => !x.itemId && x.suggest?.name === r.suggest.name && (x.tx.amount > 0) === (kind === "income"));
          const id = Store.saveItem({ kind, name: r.suggest.name, category: r.suggest.category, type: "variable", frequency: 1,
            amount: Math.round(Math.abs(r.tx.amount)) });
          for (const x of same) { x.itemId = id; x.ai = true; }
          renderBankImport();
        } })) : null;
    return el("div", { class: `import-row${r.tx.amount > 0 ? " is-in" : ""}${r.ai ? " is-ai" : ""}` },
      el("span", { class: "import-date", text: `${Number(r.tx.date.slice(8))}.${Number(r.tx.date.slice(5, 7))}.` }),
      el("span", { class: "import-text", text: `${r.ai ? "✨ " : ""}${r.tx.text}` }),
      el("span", { class: "import-amount", text: kr(r.tx.amount) }),
      sel, advName, r.itemId === "new" ? importNewItemBox(r) : null, suggest);
  };
  const matched = importRows.filter((r) => r.itemId);
  const logged = importRows.filter((r) => !r.itemId && r.logged);
  const micro = importRows.filter((r) => !r.itemId && r.micro);
  const internal = importRows.filter((r) => !r.itemId && r.internal);
  const rest = importRows.filter((r) => !r.itemId && !r.logged && !r.micro && !r.internal);
  const months = [...new Set(importRows.map((r) => r.tx.date.slice(0, 7)))].sort();
  const batch = importBatch?.files.length > 1 ? importBatch : null;
  const account = Store.accounts().find((a) => a.id === importAccount.id);
  const info = document.getElementById("importFileInfo");
  info.hidden = !batch;
  info.textContent = batch ? `Fil ${batch.at} av ${batch.files.length} · ${account ? account.name : importFileName}` : "";
  document.getElementById("importCancelBtn").textContent = batch ? "Hopp over" : "Avbryt";
  document.getElementById("importStopBtn").hidden = !batch || batch.at >= batch.files.length;
  document.getElementById("importTitle").textContent = importFeed ? `Til godkjenning fra ${account?.name || "banken"}` : "Importer fra banken";
  document.getElementById("importIntro").textContent = importFeed
    ? `${importRows.length} ${importRows.length === 1 ? "transaksjon" : "transaksjoner"} appen ikke kjente igjen. Velg post, så føres de, og de samme føres av seg selv neste gang. De du ikke velger post for, ignoreres.`
    : `${importRows.length} transaksjoner fra ${monthShort(months[0])}${months.length > 1 ? ` til ${monthShort(months.at(-1))}` : ""}. ` +
    "Velg hvilken post hver hører til. Summen per post og måned blir det faktiske beløpet og erstatter det som er ført for den måneden.";
  document.getElementById("importList").replaceChildren(...[
    importFeed ? importDoublesBox() : importAccountPicker(),
    el("div", { id: "importMoves" }),
    el("div", { id: "importPrices" }),
    el("div", { id: "importMissing" }),
    el("div", { id: "importUnusual" }),
    importRecurringBox("income"),
    importRecurringBox("expense"),
    micro.length && typeof microImportNote === "function" ? microImportNote(micro) : null,
    el("div", { class: "price-head" }, el("span", { text: "Foreslått" }), el("span", { text: String(matched.length) })),
    ...(matched.length ? matched.map(row) : [el("p", { class: "muted small", text: "Ingen forslag ennå – appen lærer når du velger poster." })]),
    importAiBox(rest),
    rest.length ? el("details", { class: "import-rest" },
      el("summary", { text: `${rest.length} andre transaksjoner (ignoreres hvis du ikke velger post)` }),
      ...rest.map(row)) : null,
    logged.length ? el("details", { class: "import-rest import-logged" },
      el("summary", { text: `${logged.length} allerede ført fra kvittering (ignoreres)` }),
      ...logged.map((r) => {
        const node = row(r);
        node.querySelector(".import-text").textContent = `${r.tx.text} – ført som ${r.logged.store || "kjøp"} ${Number(r.logged.date.slice(8))}.${Number(r.logged.date.slice(5, 7))}.`;
        return node;
      })) : null,
    micro.length ? el("details", { class: "import-rest import-logged" },
      el("summary", { text: `${micro.length} mikrosparinger, ${kr(-micro.reduce((n, r) => n + r.tx.amount, 0))} (ignoreres)` }),
      ...micro.map(row)) : null,
    internal.length ? el("details", { class: "import-rest import-logged" },
      el("summary", { text: `${internal.length} overføringer mellom egne kontoer (ignoreres)` }),
      ...internal.map(row)) : null].filter(Boolean));
  updateImportSummary();
}

function importAccountPicker() {
  const accounts = shownAccounts(importAccount.id);
  if (!accounts.length) return null;
  const known = importAccount.id && accounts.find((a) => a.id === importAccount.id);
  const sel = el("select", { id: "importAccountSel", "aria-label": "Kontoen utskriften er fra",
    onchange: (e) => { importAccount.id = e.target.value; renderBankImport(); } },
  el("option", { value: "", text: "Vet ikke" }),
  ...accounts.map((a) => el("option", { value: a.id, text: `${a.name}${a.number ? ` (${formatAccountNumber(a.number)})` : ""}` })));
  sel.value = importAccount.id;
  const numberFree = importAccount.number && !accounts.some((a) => a.number === importAccount.number);
  const last = importRows.map((r) => r.tx.date).sort().at(-1);
  const balance = known && last ? el("label", { class: "import-balance" },
    el("span", { text: `Saldo etter siste transaksjon (${Number(last.slice(8))}.${Number(last.slice(5, 7))}.)` }),
    el("input", { type: "text", inputmode: "numeric", class: "amount-input", id: "importBalance", placeholder: "valgfritt",
      value: importAccount.balance, "aria-label": "Saldo etter siste transaksjon",
      oninput: (e) => { importAccount.balance = e.target.value; updateImportSummary(); } })) : null;
  return el("div", { class: "import-account" },
    el("label", {}, el("span", { text: "Kontoutskrift for " }), sel),
    balance,
    known && known.number === importAccount.number ? el("span", { class: "muted small", text: "Kjent igjen på kontonummeret." })
      : numberFree ? el("span", { class: "muted small", text: known
        ? `Kontonummeret ${formatAccountNumber(importAccount.number)} lagres på ${known.name}.`
        : `Kontonummeret i filen er ${formatAccountNumber(importAccount.number)}. Velg kontoen, så kjennes den igjen neste gang.` })
        : null);
}

// Bills paid from the statement's account but kept on another one in the app
function importMoveSuggestions() {
  if (!importAccount.id || typeof featureOn !== "function" || !featureOn("autosuggest")) return [];
  const seen = new Set();
  const out = [];
  for (const r of importRows) {
    const item = r.itemId && Store.item(r.itemId);
    if (!item || seen.has(item.id) || item.kind !== "expense" || item.card_id) continue;
    seen.add(item.id);
    if (itemMode(item) === "spending") continue;
    if (accountOf(item) !== importAccount.id) out.push(item);
  }
  return out;
}

// Fixed items the statement shows at another price: the newest month's sum,
// from the first month in a row with that sum. [{ item, old, amount, fromYm }]
function importPriceSuggestions() {
  if (typeof featureOn !== "function" || !featureOn("autosuggest")) return [];
  const byItem = new Map();
  const counts = new Map();
  for (const r of importRows) {
    const item = r.itemId && Store.item(r.itemId);
    if (!item || item.type !== "fixed" || item.interval_days || item.members) continue;
    if (item.kind === "expense" && r.tx.amount > 0) continue; // money back is no price
    if (!byItem.has(item.id)) byItem.set(item.id, { item, months: new Map() });
    const m = byItem.get(item.id).months;
    const ym = r.tx.date.slice(0, 7);
    m.set(ym, (m.get(ym) || 0) + Math.abs(r.tx.amount));
    counts.set(`${item.id}|${ym}`, (counts.get(`${item.id}|${ym}`) || 0) + 1);
  }
  const out = [];
  for (const { item, months } of byItem.values()) {
    const yms = [...months.keys()].sort();
    // Two charges in the last month look like a double charge, not a new price
    if (counts.get(`${item.id}|${yms.at(-1)}`) > 1) continue;
    const last = yms.at(-1);
    if (item.currency) {
      // Kroner vary with the rate: only a clearly different price in the currency counts
      const old = amountAtFx(item, last);
      const seen = fromNok(item.currency, months.get(last));
      const near = (nok) => Math.abs(fromNok(item.currency, nok) - seen) / seen < FX_TOLERANCE;
      if (!old || Math.abs(seen - old) / old < FX_TOLERANCE) continue;
      let from = last;
      for (let i = yms.length - 2; i >= 0 && near(months.get(yms[i])) && yms[i] === shiftYm(from, -1); i--) from = yms[i];
      out.push({ item, old, amount: roundFx(seen), fromYm: from });
      continue;
    }
    const amount = months.get(last);
    const old = amountAt(item, last);
    if (!old || Math.abs(amount - old) < 1) continue;
    let from = last;
    for (let i = yms.length - 2; i >= 0 && months.get(yms[i]) === amount && yms[i] === shiftYm(from, -1); i--) from = yms[i];
    // One month far from the old price is more often a part payment or an
    // extra one than a new price: shown, but not ticked
    out.push({ item, old, amount, fromYm: from, sure: from !== last || Math.abs(amount - old) / old <= 0.25 });
  }
  return out;
}

function renderImportPrices() {
  const box = document.getElementById("importPrices");
  if (!box) return;
  const list = importPriceSuggestions();
  if (!list.length) { box.replaceChildren(); return; }
  box.replaceChildren(el("div", { class: "type-suggest" },
    el("p", { class: "small", text: "Beløpet er et annet enn budsjettet. Endre budsjettet på posten fra nå av? Kryss bare av hvis prisen faktisk er endret, ikke for en delbetaling eller en ekstra innbetaling." }),
    ...list.map(({ item, old, amount, fromYm, sure }) => {
      if (!importPriceTicks.has(item.id)) importPriceTicks.set(item.id, sure !== false);
      return el("label", { class: "type-suggest-row" },
        el("input", { type: "checkbox", checked: importPriceTicks.get(item.id) || null, onchange: (e) => importPriceTicks.set(item.id, e.target.checked) }),
        el("span", { class: "name", text: item.name }),
        el("span", { class: amount > old === (item.kind === "expense") ? "bad" : "good", text: `${money(item, old)} → ${money(item, amount)} fra ${monthShort(fromYm)}` }));
    })));
}

// Bills on the statement's account that should have been drawn in the
// period of the file, but no row is chosen for them (±5 days)
function importMissingBills() {
  // Waiting transactions are only the unknown few: the rest of the month isn't there
  if (importFeed || !importAccount.id || typeof featureOn !== "function" || !featureOn("autosuggest")) return [];
  const dates = importRows.map((r) => r.tx.date).sort();
  if (!dates.length) return [];
  const first = dates[0];
  const last = addDays(dates.at(-1), -2); // the bank may be a day or two behind
  const bills = Store.items().filter((it) => it.kind === "expense" && !isHiddenPrivate(it)
    && itemMode(it) === "bill" && accountOf(it) === importAccount.id);
  const out = [];
  for (const p of paymentsBetween(bills, addDays(first, -1), addDays(last, 1))) {
    const found = importRows.some((r) => r.itemId === p.it.id && Math.abs(daysBetween(r.tx.date, p.date)) <= 5);
    if (!found) out.push(p);
  }
  return out;
}

function renderImportMissing() {
  const box = document.getElementById("importMissing");
  if (!box) return;
  const list = importMissingBills();
  const target = Store.accounts().find((a) => a.id === importAccount.id);
  if (!list.length || !target) { box.replaceChildren(); return; }
  box.replaceChildren(el("div", { class: "type-suggest import-missing" },
    el("p", { class: "small", text: `Ikke funnet i utskriften fra ${target.name}. Er eFakturaen glemt, avtalen stoppet, eller trekkes den fra en annen konto?` }),
    ...list.map((p) => el("div", { class: "type-suggest-row" },
      el("span", { class: "name", text: p.it.name }),
      el("span", { class: "muted", text: `${shortDate(p.date)} · ${kr(p.amount)}` })))));
}

// «Til godkjenning»: the same transaction taken several times, removed in one go
function importDoublesBox() {
  if (!importFeed || typeof bankLikelyDoubles !== "function") return null;
  const ids = bankLikelyDoubles(importFeed.accountId);
  if (!ids.length) return null;
  const accountId = importFeed.accountId;
  return el("div", { class: "type-suggest import-doubles" },
    el("p", { class: "small", text: `${ids.length} ${ids.length === 1 ? "rad ser" : "rader ser"} ut som samme transaksjon hentet flere ganger (samme beløp innen tre dager og lik tekst). Er en av dem likevel ekte, kommer den tilbake ved neste henting.` }),
    el("button", { type: "button", class: "btn-primary small-btn", text: `Fjern ${ids.length} ${ids.length === 1 ? "duplikat" : "duplikater"}`,
      onclick: () => {
        const n = bankDropPending(accountId, ids);
        document.getElementById("importDialog").close();
        render();
        showToast(`${n} ${n === 1 ? "duplikat" : "duplikater"} fjernet`, () => undoSteps(1));
        if (bankPending(accountId).length) openBankReview(accountId);
      } }));
}

// Worth a look before importing: the same charge twice within a few days,
// and bills far above their usual amount
function importUnusual() {
  if (typeof featureOn !== "function" || !featureOn("unusual")) return { dups: [], high: [] };
  const rows = importRows.filter((r) => r.tx.amount < 0 && !r.micro && !r.internal && !r.logged)
    .sort((a, b) => a.tx.date.localeCompare(b.tx.date));
  const dups = [];
  const seen = new Map();
  for (const r of rows) {
    if (r.dupIgnored) { dups.push({ second: r, ignored: true }); continue; }
    const item = r.itemId && Store.item(r.itemId);
    // Two coffees the same day is normal; two of a bill (or a big amount) is not
    if (item ? itemMode(item) !== "bill" : -r.tx.amount < 500) continue;
    const key = `${bankPattern(r.tx.text)}|${r.tx.amount}`;
    const prev = seen.get(key);
    if (prev && daysBetween(prev.tx.date, r.tx.date) <= 3) dups.push({ first: prev, second: r });
    else seen.set(key, r);
  }
  const sums = new Map();
  for (const r of rows.filter((x) => x.itemId)) {
    const key = `${r.itemId}|${r.tx.date.slice(0, 7)}`;
    if (!sums.has(key)) sums.set(key, { item: Store.item(r.itemId), ym: r.tx.date.slice(0, 7), amount: 0 });
    sums.get(key).amount -= r.tx.amount;
  }
  const usual = new Map();
  const high = [...sums.values()].filter((x) => x.item).map((x) => {
    if (!usual.has(x.ym)) usual.set(x.ym, usualAmounts(x.ym));
    return { ...x, usual: usual.get(x.ym)(x.item) };
  }).filter((x) => isUnusual(x.item, Math.round(x.amount), x.usual));
  return { dups, high };
}

function renderImportUnusual() {
  const box = document.getElementById("importUnusual");
  if (!box) return;
  const { dups, high } = importUnusual();
  if (!dups.length && !high.length) { box.replaceChildren(); return; }
  const day = (r) => `${Number(r.tx.date.slice(8))}.${Number(r.tx.date.slice(5, 7))}.`;
  box.replaceChildren(el("div", { class: "type-suggest import-unusual" },
    el("p", { class: "small", text: "Verdt å sjekke – feil faktura eller dobbelttrekk?" }),
    ...high.map((x) => el("div", { class: "type-suggest-row" },
      el("span", { class: "name", text: x.item.name }),
      el("span", { class: "bad-text", text: `${kr(x.amount)} i ${monthShort(x.ym)} – vanligvis ca. ${kr(x.usual)}` }))),
    ...dups.map((d) => el("div", { class: "type-suggest-row" },
      el("span", { class: "name", text: d.second.tx.text }),
      d.ignored
        ? el("span", { class: "muted", text: `${day(d.second)} ignoreres` })
        : el("span", { class: "bad-text", text: `${kr(-d.second.tx.amount)} trukket to ganger (${day(d.first)} og ${day(d.second)})` }),
      d.ignored
        ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Angre",
          onclick: () => { d.second.dupIgnored = false; d.second.itemId = d.second.dupItemId || ""; renderBankImport(); } })
        : d.second.itemId ? el("button", { type: "button", class: "btn-ghost small-btn", text: "Ignorer det ene",
          onclick: () => { d.second.dupIgnored = true; d.second.dupItemId = d.second.itemId; d.second.itemId = ""; renderBankImport(); } }) : null))));
}

function renderImportMoves() {
  const box = document.getElementById("importMoves");
  if (!box) return;
  const list = importMoveSuggestions();
  const target = Store.accounts().find((a) => a.id === importAccount.id);
  if (!list.length || !target) { box.replaceChildren(); return; }
  box.replaceChildren(el("div", { class: "type-suggest" },
    el("p", { class: "small", text: `Pengene gikk fra ${target.name}, men disse postene betales fra en annen konto i appen. Flytte postene til ${target.name}?` }),
    ...list.map((it) => {
      if (!importMoves.has(it.id)) importMoves.set(it.id, importRows.some((r) => r.itemId === it.id && !r.ai));
      return el("label", { class: "type-suggest-row" },
        el("input", { type: "checkbox", checked: importMoves.get(it.id) || null, onchange: (e) => importMoves.set(it.id, e.target.checked) }),
        el("span", { class: "name", text: it.name }),
        el("span", { class: "muted", text: `står på ${accountNameOf(accountOf(it))}` }));
    })));
}

// Suggested items for money that comes back every month, with undo on the row
// (the toast is behind the dialog)
function importRecurringBox(kind) {
  if (typeof featureOn !== "function" || !featureOn("autosuggest")) return null;
  const income = kind === "income";
  const list = recurringTransactions(importRows, kind, Store.items().filter((it) => it.kind === kind));
  const added = [...importRecurringAdded.values()].filter((x) => x.kind === kind && Store.item(x.id));
  if (!list.length && !added.length) return null;
  const target = Store.accounts().find((a) => a.id === importAccount.id);
  const sameSender = (r, key) => (income ? r.tx.amount > 0 : r.tx.amount < 0) && !r.internal && !r.micro && !r.logged && bankPattern(r.tx.text) === key;
  return el("div", { class: `type-suggest import-income import-${kind}` },
    el("p", { class: "small", text: income
      ? "Fast inntekt i utskriften. Som inntektspost vet appen når neste utbetaling kommer:"
      : "Faste trekk i utskriften som ingen post har. Som post kommer de med i budsjettet og betalingsplanen:" }),
    ...list.map((s) => el("div", { class: "type-suggest-row" },
      el("span", { class: "name", text: s.name }),
      el("span", { class: "muted", text: `${income ? "rundt" : s.variable ? "varierer, rundt" : "fast, rundt"} den ${s.day}. · ${!income && s.variable ? "ca. " : ""}${kr(s.amount)} · ${s.months} mnd` }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Legg til",
        onclick: () => {
          const id = Store.saveItem(income
            ? { kind: "income", name: s.name, category: "Arbeid", type: "fixed", frequency: 1,
              amount: s.amount, due_day: s.day, account_id: target ? target.id : null }
            : { kind: "expense", name: s.name, category: guessBillCategory(s.name), type: s.variable ? "variable" : "fixed", frequency: 1,
              amount: s.amount, due_day: s.day, mode: "bill", account_id: target ? target.id : null });
          // The months from this sender go on the new item
          for (const r of importRows) if (sameSender(r, s.key)) r.itemId = id;
          importRecurringAdded.set(`${kind}:${s.key}`, { id, s, kind });
          renderBankImport();
        } }))),
    ...added.map(({ id, s }) => el("div", { class: "type-suggest-row" },
      el("span", { class: "name", text: s.name }),
      el("span", { class: "muted", text: `lagt til, den ${s.day}.` }),
      el("button", { type: "button", class: "btn-ghost small-btn", text: "Angre",
        onclick: () => {
          if (Store.history[0]?.changes.some((c) => c.table === "items" && c.id === id)) undoSteps(1);
          else Store.setDeleted(id, true);
          for (const r of importRows) if (r.itemId === id) r.itemId = "";
          importRecurringAdded.delete(`${kind}:${s.key}`);
          renderBankImport();
        } }))));
}

function updateImportSummary() {
  renderImportMoves();
  renderImportPrices();
  renderImportMissing();
  renderImportUnusual();
  const n = importRows.filter((r) => r.itemId).length;
  const verb = importFeed ? "Godkjenn" : "Importer";
  document.getElementById("importApplyBtn").textContent = n ? `${verb} ${n}` : verb;
  const balance = importAccount.id && String(importAccount.balance || "").trim();
  // Approving none is allowed there: all of them are then ignored
  document.getElementById("importApplyBtn").disabled = !importFeed && !n && !balance;
}

function initBankImport() {
  const input = document.getElementById("bankFile");
  document.getElementById("bankImportBtn").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    if (input.files.length) openBankImports(input.files);
    input.value = "";
  });
  const dialog = document.getElementById("importDialog");
  // «Hopp over» (Avbryt with one file): this file is left out, the next comes
  document.getElementById("importCancelBtn").addEventListener("click", () => {
    if (importBatch) importBatch.skipped.push(importFileName);
    dialog.close();
    nextBankImport();
  });
  // Esc or «Avbryt resten»: stop here; what was imported stays
  const stop = () => {
    if (importBatch) {
      importBatch.skipped.push(importFileName, ...importBatch.files.slice(importBatch.at).map((f) => f.name));
      importBatch.at = importBatch.files.length;
    }
    dialog.close();
    finishBankImports();
  };
  document.getElementById("importStopBtn").addEventListener("click", stop);
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); stop(); });
  dialog.addEventListener("close", () => { importFeed = null; });
  document.getElementById("importApplyBtn").addEventListener("click", () => {
    // «Ny post …» without «Opprett»: ignored, like no item
    for (const r of importRows) if (r.itemId === "new") r.itemId = "";
    const moves = importMoveSuggestions().map((it) => it.id).filter((id) => importMoves.get(id));
    const balance = parseAmount(importAccount.balance);
    const prices = importPriceSuggestions().filter((p) => importPriceTicks.get(p.item.id))
      .map((p) => ({ itemId: p.item.id, fromYm: p.fromYm, amount: p.amount }));
    if (importFeed) {
      const n = bankApplyReviewed(importFeed.accountId, importRows, { moves, prices });
      importFeed = null;
      dialog.close();
      showToast(`Godkjent: ${n} beløp oppdatert`, () => undoSteps(1));
      render();
      return;
    }
    const n = applyBankImport(importRows, { accountId: importAccount.id, number: importAccount.number, moves, prices,
      balance: balance === null || Number.isNaN(balance) ? undefined : balance });
    dialog.close();
    const saved = Number.isFinite(balance) && importAccount.id;
    if (importBatch?.files.length > 1) {
      importBatch.applied += 1;
      importBatch.amounts += n;
      if (saved) importBatch.balances += 1;
      render();
      nextBankImport();
      return;
    }
    importBatch = null;
    showToast(`Importert: ${n} beløp oppdatert${saved ? " · saldo lagret" : ""}`, () => undoSteps(1));
    render();
  });
}

if (typeof module !== "undefined") {
  module.exports = { parseBankCsv, parseCsvRows, parseBankAmount, parseBankDate, bankPattern, bankIdPattern, cardText, isEmptyBankRule, suggestItem, decodeBankFile,
    statementAccountNumber, isOwnTransfer, recurringIncome, recurringTransactions, guessBillCategory };
}
