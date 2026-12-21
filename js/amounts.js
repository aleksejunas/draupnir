// An item's amount for a month is worked out when it is read (Store.readActuals),
// not stored by whoever wrote last:
//   1. an amount typed in by hand (a row in actuals) wins,
//   2. else the sum of the month's invoices (invoice.js),
//   3. else the bank transactions of the month that pay no invoice.
// Plain logic, no database: tested in tests/invoice.test.mjs.

// overrides: [{ item_id, amount }]   amounts typed in for the month
// invoices: [{ item_id, amount }]    invoices counting for the month
// transactions: [{ id, item_id, amount }]  the month's bank transactions (signed, as from the bank)
// allocated: Map tx id -> kr of it that pays invoices
// kinds: Map item id -> "income" | "expense"
// -> { amounts, source ("manual" | "invoices" | "bank"), computed (what 2 and 3 give) }, Maps by item id
function monthAmounts({ overrides = [], invoices = [], transactions = [], allocated = new Map(), kinds = new Map() }) {
  const fromInvoices = new Map();
  for (const r of invoices) fromInvoices.set(r.item_id, (fromInvoices.get(r.item_id) || 0) + r.amount);
  const fromBank = new Map();
  // Money back on a bill (a refund, Norgespris from the grid company): less
  // spent that month, also when the month's invoices give the amount
  const refunds = new Map();
  for (const t of transactions) {
    const income = kinds.get(t.item_id) === "income";
    const value = income ? t.amount : -t.amount - (allocated.get(t.id) || 0);
    if (value !== 0) fromBank.set(t.item_id, (fromBank.get(t.item_id) || 0) + value);
    if (!income && t.amount > 0) refunds.set(t.item_id, (refunds.get(t.item_id) || 0) + t.amount);
  }
  const computed = new Map(fromBank);
  for (const [id, sum] of fromInvoices) computed.set(id, sum - (refunds.get(id) || 0));
  const amounts = new Map();
  const source = new Map();
  for (const [id, sum] of computed) {
    amounts.set(id, sum);
    source.set(id, fromInvoices.has(id) ? "invoices" : "bank");
  }
  for (const r of overrides) {
    amounts.set(r.item_id, r.amount);
    source.set(r.item_id, "manual");
  }
  return { amounts, source, computed };
}
