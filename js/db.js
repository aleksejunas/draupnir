// SQLite storage (sql.js): schema, local persistence in IndexedDB, queries
// and row-level merge used by the Dropbox sync.

// Names in Norwegian order (Æ, Ø, Å last; «konto 2» before «konto 10»).
// SQLite's NOCASE puts Å before Æ and Ø, so lists are sorted here instead.
const NB_COLLATOR = new Intl.Collator("nb", { sensitivity: "base", numeric: true });
function nbCompare(a, b) {
  return NB_COLLATOR.compare(String(a ?? ""), String(b ?? ""));
}
function byName(a, b) {
  return nbCompare(a.name, b.name);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,            -- 'income' | 'expense'
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  subcategory TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,            -- 'fixed' | 'variable'
  frequency INTEGER NOT NULL DEFAULT 1,  -- months between payments: 1 | 3 | 12
  amount INTEGER NOT NULL DEFAULT 0,     -- kr per payment
  sort INTEGER NOT NULL DEFAULT 0,
  person_id TEXT,                -- NULL = shared
  private INTEGER NOT NULL DEFAULT 0,    -- 1 = details only shown to person_id
  due_day INTEGER,               -- day of month it is paid/drawn (31 = last day)
  due_month INTEGER,             -- 1-12: month of the (first) payment for quarterly/yearly
  interval_days INTEGER,         -- 7 or 14: paid weekly/every other week instead of monthly
  anchor_date TEXT,              -- 'YYYY-MM-DD': one known payment date for interval_days
  once_date TEXT,                -- 'YYYY-MM-DD': a one-off payment on this date only
  end_ym TEXT,                   -- 'YYYY-MM': last month (cancelled subscriptions etc.)
  review INTEGER NOT NULL DEFAULT 0,     -- 1 = ask now and then if it's still in use
  reviewed_at TEXT,              -- 'YYYY-MM-DD' of the last "yes, still using it"
  account_id TEXT,               -- account it's drawn from / paid into; NULL = spending account
  pay_method TEXT,               -- expenses: 'autotrekk' | 'efaktura' | 'kort'; NULL = not set
  card_id TEXT,                  -- the card, when pay_method = 'kort'
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS people(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS actuals(
  id TEXT PRIMARY KEY,           -- item_id || ':' || ym
  item_id TEXT NOT NULL,
  ym TEXT NOT NULL,              -- 'YYYY-MM'
  pay_date TEXT,                 -- 'YYYY-MM-DD' for one payment of a weekly/biweekly item
  amount INTEGER,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS actuals_ym ON actuals(ym);
CREATE TABLE IF NOT EXISTS price_changes(
  id TEXT PRIMARY KEY,           -- item_id || ':' || from_ym
  item_id TEXT NOT NULL,
  from_ym TEXT NOT NULL,         -- 'YYYY-MM': new amount applies from this month on
  amount INTEGER NOT NULL,       -- kr per payment, same unit as items.amount
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS accounts(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  person_id TEXT,                -- NULL = shared
  spending INTEGER NOT NULL DEFAULT 0,   -- 1 = everyday account (food etc.), 0 = for bills
  number TEXT,                   -- account number, 11 digits, optional
  type TEXT,                     -- 'spending' | 'bills' | 'savings' | 'credit' (NULL in old rows: from the spending flag)
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cards(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,            -- e.g. 'Visa', 'Mastercard Kari'
  bank TEXT NOT NULL DEFAULT '',
  account_id TEXT,               -- account the card draws from; NULL = spending account
  last4 TEXT,                    -- last four digits, to recognise it on receipts
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS loans(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'annuity',  -- 'annuity' (same payment every month) | 'serial' (same instalment)
  balance INTEGER NOT NULL DEFAULT 0,    -- kr owed at balance_ym, after that month's payment
  balance_ym TEXT NOT NULL,      -- 'YYYY-MM' the balance is from
  rate REAL NOT NULL DEFAULT 0,  -- nominal interest, % a year
  end_ym TEXT NOT NULL,          -- 'YYYY-MM' of the last payment
  fee INTEGER NOT NULL DEFAULT 0,        -- kr per payment (termingebyr)
  original INTEGER,              -- kr first borrowed, optional (how much is paid down)
  item_id TEXT,                  -- the bill the payment is drawn as, optional
  person_id TEXT,                -- NULL = shared
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS assets(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,            -- «Bolig», «Bil», «Aksjefond»
  value INTEGER NOT NULL DEFAULT 0,      -- kr it is worth (your own estimate)
  value_date TEXT,               -- 'YYYY-MM-DD' the value was set
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS goals(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  target INTEGER NOT NULL DEFAULT 0,     -- kr to reach
  saved INTEGER NOT NULL DEFAULT 0,      -- kr saved so far
  monthly INTEGER NOT NULL DEFAULT 0,    -- planned kr per month
  deadline TEXT,                 -- 'YYYY-MM', optional
  person_id TEXT,                -- NULL = shared
  account_id TEXT,               -- the savings account it is kept on, optional
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS import_rules(
  id TEXT PRIMARY KEY,           -- normalised bank text, see bankPattern()
  item_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS settings(
  id TEXT PRIMARY KEY,           -- e.g. 'balance:<account id>'
  value TEXT,                    -- JSON
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS purchases(
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL,      -- rows from the same receipt/purchase share it
  date TEXT NOT NULL,            -- 'YYYY-MM-DD'
  ym TEXT NOT NULL,              -- 'YYYY-MM'
  store TEXT NOT NULL DEFAULT '',
  item_id TEXT NOT NULL,         -- the budget item it counts towards
  amount INTEGER NOT NULL,       -- kr
  lines TEXT,                    -- JSON [{text, amount}] read from the receipt
  source TEXT NOT NULL DEFAULT 'manual', -- 'manual' | 'receipt' | 'bank'
  image_path TEXT,               -- Dropbox path of the stored receipt photo
  account_id TEXT,               -- NULL = the item's own account
  card_id TEXT,                  -- the card it was paid with, if any
  private_person TEXT,           -- from a bank account shared as «private»: only this person sees the details
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS purchases_ym ON purchases(ym);
CREATE TABLE IF NOT EXISTS events(
  id TEXT PRIMARY KEY,           -- fixed for things that happen once (e.g. 'close:2026-11'), else random
  date TEXT NOT NULL,            -- 'YYYY-MM-DD'
  kind TEXT NOT NULL,            -- 'logged' | 'budget' | 'close' | 'deposit' | 'goal' | 'claim'
  ref TEXT,                      -- the goal, item, reward or month it is about
  amount INTEGER NOT NULL DEFAULT 0, -- kr (deposits)
  points INTEGER NOT NULL DEFAULT 0, -- earned, or spent (negative) on a reward
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS events_date ON events(date);
CREATE TABLE IF NOT EXISTS rewards(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0, -- price
  repeat INTEGER NOT NULL DEFAULT 1, -- 1 = can be claimed again
  claimed_at TEXT,               -- one-off rewards: when claimed
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS invoices(
  id TEXT PRIMARY KEY,           -- creditor || ':' || invoice_no, 'kid:' || kid, or random (invoice.js)
  item_id TEXT NOT NULL,         -- the bill it counts towards
  creditor TEXT NOT NULL,        -- account number paid to, else the sender name in lower case
  invoice_no TEXT,
  kid TEXT,
  period_start TEXT,             -- 'YYYY-MM-DD'
  period_end TEXT,
  due TEXT,                      -- 'YYYY-MM-DD'
  ym TEXT NOT NULL,              -- 'YYYY-MM': the month it counts for
  amount INTEGER NOT NULL,       -- kr
  doc TEXT,                      -- one part of an invoice split over bills: the invoice's id (its parts share it)
  part TEXT,                     -- what the part is («Bilforsikring»)
  autopay INTEGER NOT NULL DEFAULT 0,    -- 1 = drawn automatically (AvtaleGiro, autotrekk)
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS transactions(
  id TEXT PRIMARY KEY,           -- date:amount:text pattern (bankTxId), the same from the bank feed and a CSV file
  date TEXT NOT NULL,            -- 'YYYY-MM-DD'
  ym TEXT NOT NULL,
  item_id TEXT NOT NULL,         -- the bill or income it belongs to (purchases are rows in purchases)
  amount INTEGER NOT NULL,       -- kr, signed as from the bank (a payment is negative)
  account_id TEXT,
  counterparty TEXT,             -- account number paid to / from, 11 digits
  kid TEXT,                      -- a KID of a stored invoice found in it
  text TEXT NOT NULL DEFAULT '', -- the bank's text, at most 80 characters
  manual INTEGER NOT NULL DEFAULT 0, -- 1 = which invoices it pays was set by hand: left alone
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS transactions_ym ON transactions(ym);
CREATE TABLE IF NOT EXISTS allocations(
  id TEXT PRIMARY KEY,           -- tx_id || '|' || invoice_id
  tx_id TEXT NOT NULL,           -- a transactions id, or 'manual:' || date for «Merk betalt»
  tx_date TEXT NOT NULL,         -- 'YYYY-MM-DD' it was paid
  invoice_id TEXT NOT NULL,
  amount INTEGER NOT NULL,       -- kr of the payment that covers this invoice
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS advances(
  id TEXT PRIMARY KEY,           -- money given to someone who shops for you (advance.js)
  date TEXT NOT NULL,            -- 'YYYY-MM-DD' it was given
  name TEXT NOT NULL DEFAULT '', -- who, e.g. 'Sønnen'
  amount INTEGER NOT NULL,       -- kr given
  account_id TEXT,               -- the account it went from
  person_id TEXT,                -- who in the household gave it
  counterparty TEXT,             -- their account number or bank text, to know the money back
  tx_id TEXT,                    -- the bank transaction it went out with
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS advance_moves(
  id TEXT PRIMARY KEY,
  advance_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,            -- 'back' (to the account), 'cash', 'paid' (you paid them; negative)
  amount INTEGER NOT NULL,       -- kr that left the rest
  tx_id TEXT,                    -- the bank transaction, for back and paid from the bank
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1');
`;

// Tables that are synced, with the columns copied during merge
const SYNCED_TABLES = {
  items: ["id", "kind", "name", "category", "subcategory", "type",
    "frequency", "amount", "sort", "person_id", "private", "due_day", "due_month",
    "interval_days", "anchor_date", "once_date", "end_ym", "review", "reviewed_at",
    "account_id", "pay_method", "card_id", "mode", "unsure", "currency", "note", "sealed", "updated_at", "deleted"],
  accounts: ["id", "name", "person_id", "spending", "number", "type", "hidden", "sort", "updated_at", "deleted"],
  cards: ["id", "name", "bank", "account_id", "last4", "sort", "updated_at", "deleted"],
  settings: ["id", "value", "sealed", "updated_at", "deleted"],
  import_rules: ["id", "item_id", "pattern", "sealed", "updated_at", "deleted"],
  goals: ["id", "name", "target", "saved", "monthly", "deadline", "person_id", "account_id", "sort", "updated_at", "deleted"],
  assets: ["id", "name", "value", "value_date", "sort", "updated_at", "deleted"],
  loans: ["id", "name", "kind", "balance", "balance_ym", "rate", "end_ym", "fee", "original", "item_id", "person_id", "sort", "updated_at", "deleted"],
  purchases: ["id", "receipt_id", "date", "ym", "store", "item_id", "amount", "lines", "source",
    "image_path", "account_id", "card_id", "private_person", "advance_id", "sealed", "updated_at", "deleted"],
  people: ["id", "name", "sort", "updated_at", "deleted"],
  price_changes: ["id", "item_id", "from_ym", "amount", "updated_at", "deleted"],
  actuals: ["id", "item_id", "ym", "pay_date", "amount", "updated_at", "deleted"],
  events: ["id", "date", "kind", "ref", "amount", "points", "updated_at", "deleted"],
  rewards: ["id", "name", "points", "repeat", "claimed_at", "sort", "updated_at", "deleted"],
  invoices: ["id", "item_id", "creditor", "invoice_no", "kid", "period_start", "period_end", "due", "ym", "amount", "doc", "part", "autopay", "sealed", "updated_at", "deleted"],
  transactions: ["id", "date", "ym", "item_id", "amount", "account_id", "counterparty", "kid", "text", "manual", "sealed", "updated_at", "deleted"],
  allocations: ["id", "tx_id", "tx_date", "invoice_id", "amount", "updated_at", "deleted"],
  advances: ["id", "date", "name", "amount", "account_id", "person_id", "counterparty", "tx_id", "sealed", "updated_at", "deleted"],
  advance_moves: ["id", "advance_id", "date", "kind", "amount", "tx_id", "updated_at", "deleted"],
};

function ensureSchema(db) {
  db.exec(SCHEMA);
  // Columns added after the first version: add them to older files
  const actualCols = queryAll(db, "PRAGMA table_info(actuals)").map((c) => c.name);
  if (!actualCols.includes("pay_date")) db.exec("ALTER TABLE actuals ADD COLUMN pay_date TEXT");
  const purchaseCols = queryAll(db, "PRAGMA table_info(purchases)").map((c) => c.name);
  if (!purchaseCols.includes("card_id")) db.exec("ALTER TABLE purchases ADD COLUMN card_id TEXT");
  if (!purchaseCols.includes("private_person")) db.exec("ALTER TABLE purchases ADD COLUMN private_person TEXT");
  // Encrypted with the owner's password (seal.js); the readable columns hold neutral values
  if (!purchaseCols.includes("sealed")) db.exec("ALTER TABLE purchases ADD COLUMN sealed TEXT");
  if (!purchaseCols.includes("advance_id")) db.exec("ALTER TABLE purchases ADD COLUMN advance_id TEXT");
  // Locked private rows (seal.js)
  for (const table of ["items", "settings", "import_rules", "invoices", "transactions", "advances"]) {
    if (!queryAll(db, `PRAGMA table_info(${table})`).some((c) => c.name === "sealed")) db.exec(`ALTER TABLE ${table} ADD COLUMN sealed TEXT`);
  }
  // A rule's bank text when its id is opaque (seal.js)
  if (!queryAll(db, "PRAGMA table_info(import_rules)").some((c) => c.name === "pattern")) db.exec("ALTER TABLE import_rules ADD COLUMN pattern TEXT");
  const invoiceCols = queryAll(db, "PRAGMA table_info(invoices)").map((c) => c.name);
  if (!invoiceCols.includes("doc")) db.exec("ALTER TABLE invoices ADD COLUMN doc TEXT");
  if (!invoiceCols.includes("part")) db.exec("ALTER TABLE invoices ADD COLUMN part TEXT");
  if (!invoiceCols.includes("autopay")) db.exec("ALTER TABLE invoices ADD COLUMN autopay INTEGER NOT NULL DEFAULT 0");
  const accountCols = queryAll(db, "PRAGMA table_info(accounts)").map((c) => c.name);
  if (!accountCols.includes("number")) db.exec("ALTER TABLE accounts ADD COLUMN number TEXT");
  if (!accountCols.includes("type")) db.exec("ALTER TABLE accounts ADD COLUMN type TEXT");
  // Hidden: kept, but left out of «Igjen til neste utbetaling» and the pickers
  if (!accountCols.includes("hidden")) db.exec("ALTER TABLE accounts ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0");
  const cardCols = queryAll(db, "PRAGMA table_info(cards)").map((c) => c.name);
  if (!cardCols.includes("last4")) db.exec("ALTER TABLE cards ADD COLUMN last4 TEXT");
  const goalCols = queryAll(db, "PRAGMA table_info(goals)").map((c) => c.name);
  if (!goalCols.includes("account_id")) db.exec("ALTER TABLE goals ADD COLUMN account_id TEXT");
  const itemCols = queryAll(db, "PRAGMA table_info(items)").map((c) => c.name);
  const added = {
    person_id: "TEXT",
    private: "INTEGER NOT NULL DEFAULT 0",
    due_day: "INTEGER",
    due_month: "INTEGER",
    interval_days: "INTEGER",
    anchor_date: "TEXT",
    once_date: "TEXT",
    end_ym: "TEXT",
    review: "INTEGER NOT NULL DEFAULT 0",
    reviewed_at: "TEXT",
    account_id: "TEXT",
    pay_method: "TEXT",
    card_id: "TEXT",
    mode: "TEXT",
    unsure: "INTEGER NOT NULL DEFAULT 0", // 1 = the amount is a guess, not confirmed
    currency: "TEXT", // NULL = NOK; else 'USD', 'EUR' …: amount and price changes are in it (fx.js)
    note: "TEXT", // the user's own note («Olas telefon, også parkering»); sealed with the name when private
  };
  for (const [col, type] of Object.entries(added)) {
    if (!itemCols.includes(col)) db.exec(`ALTER TABLE items ADD COLUMN ${col} ${type}`);
  }
  // Existing subscriptions get the half-yearly review when the column arrives.
  // Every copy of the file is migrated the same way, so sync stays consistent.
  // (A meta flag, not the column: the column shipped a version before the review.)
  // «Føres som» used to be guessed from other fields: store the guess once,
  // so it can be seen and changed. Same on every copy, like the review flag.
  if (!queryAll(db, "SELECT 1 FROM meta WHERE key = 'mode_migrated'").length) {
    for (const it of queryAll(db, "SELECT * FROM items WHERE kind = 'expense' AND mode IS NULL")) {
      db.run("UPDATE items SET mode = ? WHERE id = ?", [guessItemMode(it), it.id]);
    }
    db.exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('mode_migrated', '1')");
  }
  migrateTransactions(db);
  if (!queryAll(db, "SELECT 1 FROM meta WHERE key = 'review_migrated'").length) {
    db.exec(`UPDATE items SET review = 1 WHERE category LIKE '%abonnement%' AND kind = 'expense';
             INSERT OR REPLACE INTO meta(key, value) VALUES ('review_migrated', '1')`);
  }
}

// Month amounts became worked out when read (amounts.js). Once per file:
// the bank transactions of bills and income still in bankseen become rows in
// transactions, and a stored amount goes when the month now gets the same
// from them, or the month has invoices (it was their sum). Every other stored
// amount stays, as typed in by hand, so nothing is lost.
function migrateTransactions(db) {
  if (queryAll(db, "SELECT 1 FROM meta WHERE key = 'tx_migrated'").length) return;
  if (typeof bankTxId !== "function") return; // bankimport.js not loaded (tests): next time
  const now = Date.now();
  const items = new Map(queryAll(db, "SELECT * FROM items WHERE deleted = 0").map((it) => [it.id, it]));
  const logged = (it) => it && !it.interval_days && (it.kind === "income" || itemMode(it) !== "spending");
  for (const row of queryAll(db, "SELECT id, value FROM settings WHERE id LIKE 'bankseen:%' AND deleted = 0")) {
    let seen;
    try { seen = JSON.parse(row.value); } catch { continue; }
    for (const e of Object.values(seen?.tx || {})) {
      const it = items.get(e.s);
      if (!logged(it) || !e.d || !e.a) continue;
      db.run(`INSERT OR IGNORE INTO transactions(id, date, ym, item_id, amount, account_id, counterparty, kid, text, manual, updated_at, deleted)
              VALUES(?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0, ?, 0)`,
      [bankTxId(e.d, e.a, e.t || ""), e.d, e.d.slice(0, 7), it.id, e.a, row.id.slice(9), String(e.t || "").slice(0, 80), now]);
    }
  }
  for (const a of queryAll(db, "SELECT * FROM actuals WHERE deleted = 0 AND pay_date IS NULL AND amount IS NOT NULL")) {
    const it = items.get(a.item_id);
    const invoiced = queryAll(db, "SELECT 1 FROM invoices WHERE deleted = 0 AND item_id = ? AND ym = ? LIMIT 1", [a.item_id, a.ym]).length;
    const txs = queryAll(db, "SELECT amount FROM transactions WHERE deleted = 0 AND item_id = ? AND ym = ?", [a.item_id, a.ym]);
    const fromBank = txs.reduce((s, t) => s + (it?.kind === "income" ? t.amount : -t.amount), 0);
    if (invoiced || (txs.length && fromBank === a.amount)) db.run("UPDATE actuals SET deleted = 1, updated_at = ? WHERE id = ?", [now, a.id]);
  }
  db.exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('tx_migrated', '1')");
}

// Food is the most common purchase
function isFoodItem(it) {
  return /\bmat\b|dagligvar/i.test(`${it.name} ${it.category}`);
}

// «Føres som» for an expense: a bill (one amount a month, maybe with a due
// date) or spending (filled by purchases and receipts). Items stored before
// the field existed get it from what they look like.
function guessItemMode(it) {
  if (isFoodItem(it)) return "spending";
  const bill = it.type !== "variable" || it.due_day || it.interval_days || it.once_date || (it.frequency || 1) !== 1
    || it.pay_method === "autotrekk" || it.pay_method === "efaktura" || /abonnement/i.test(it.category || "");
  return bill ? "bill" : "spending";
}
function itemMode(it) {
  return it.kind !== "expense" ? null : it.mode || guessItemMode(it);
}

// Today as 'YYYY-MM-DD' in local time
function isoToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function queryAll(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

// Copy rows from `src` into `dst` where src is newer (newest updated_at wins).
// Returns how many rows changed in dst, and whether dst has rows src lacks
// or holds an older version of (i.e. dst must be uploaded).
function mergeDatabases(dst, src) {
  let changed = 0;
  let dstHasNewer = false;
  dst.exec("BEGIN");
  try {
    for (const [table, cols] of Object.entries(SYNCED_TABLES)) {
      const mine = new Map(
        queryAll(dst, `SELECT id, updated_at FROM ${table}`).map((r) => [r.id, r.updated_at]),
      );
      const seen = new Set();
      const insert = dst.prepare(
        `INSERT OR REPLACE INTO ${table}(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
      );
      for (const row of queryAll(src, `SELECT * FROM ${table}`)) {
        seen.add(row.id);
        const local = mine.get(row.id);
        if (local === undefined || row.updated_at > local) {
          insert.run(cols.map((c) => row[c] ?? null));
          changed++;
        } else if (local > row.updated_at) {
          dstHasNewer = true;
        }
      }
      insert.free();
      for (const id of mine.keys()) if (!seen.has(id)) dstHasNewer = true;
    }
    dst.exec("COMMIT");
  } catch (e) {
    dst.exec("ROLLBACK");
    throw e;
  }
  return { changed, dstHasNewer };
}

// ---- IndexedDB: the local copy of the database file ----

const IDB_NAME = "draupnir";
const IDB_STORE = "files";
const IDB_BACKUPS = "backups"; // key -> database bytes, see backup.js
const IDB_KEY = "db";

function idbRequest(mode, fn, store = IDB_STORE) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(IDB_NAME, 2);
    open.onupgradeneeded = () => {
      for (const name of [IDB_STORE, IDB_BACKUPS]) {
        if (!open.result.objectStoreNames.contains(name)) open.result.createObjectStore(name);
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}

// ---- Store: the app's single database handle ----

const Store = {
  SQL: null,
  db: null,
  onChange: null, // set by the app: called after every local write
  lastStamp: 0,
  saveTimer: null,

  async init() {
    this.SQL = await initSqlJs({ locateFile: (f) => `vendor/${f}` });
    let bytes = null;
    try {
      bytes = await idbRequest("readonly", (s) => s.get(IDB_KEY));
    } catch (e) {
      console.error("Could not read local database:", e);
    }
    this.db = bytes ? new this.SQL.Database(bytes) : new this.SQL.Database();
    ensureSchema(this.db);
    this.watchWrites(this.db);
    // Last chance to save when the app is hidden or closed
    const flush = () => { if (this.saveTimer) this.persistNow(); };
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  },

  // Monotonic timestamp so two quick edits never share updated_at
  stamp() {
    this.lastStamp = Math.max(Date.now(), this.lastStamp + 1);
    return this.lastStamp;
  },

  exportBytes() {
    return this.db.export();
  },

  persistNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const bytes = this.exportBytes();
    return idbRequest("readwrite", (s) => s.put(bytes, IDB_KEY)).catch((e) =>
      console.error("Could not save local database:", e),
    );
  },

  // Save right after the current task, so a burst of writes is saved once but
  // nothing waits long enough to be lost if the app is closed straight away
  persist() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persistNow(), 0);
  },

  // ---- Undo history (per device, last 50 changes) ----
  // Each entry holds the rows as they were before the change. Undoing writes
  // them back with fresh timestamps, so the undo syncs like any other edit.

  history: (() => {
    try {
      return JSON.parse(localStorage.getItem("draupnir-history")) || [];
    } catch {
      return [];
    }
  })(),
  batchEntry: null,

  saveHistory() {
    try {
      localStorage.setItem("draupnir-history", JSON.stringify(this.history));
    } catch (e) {
      console.error("Could not save undo history:", e);
    }
  },

  // Call before changing rows: refs is a list of [table, id]
  remember(label, refs) {
    const changes = refs.map(([table, id]) => ({
      table, id,
      before: queryAll(this.db, `SELECT * FROM ${table} WHERE id = ?`, [id])[0] || null,
    }));
    if (this.batchEntry) {
      this.batchEntry.changes.push(...changes);
      return;
    }
    this.history.unshift({ label, at: Date.now(), changes });
    if (this.history.length > 50) this.history.length = 50;
    this.saveHistory();
  },

  // Several writes as one undo step
  batch(label, fn) {
    if (this.batchEntry) { fn(); return; } // inside another batch: part of its step
    this.batchEntry = { label, at: Date.now(), changes: [] };
    try {
      fn();
    } finally {
      const entry = this.batchEntry;
      this.batchEntry = null;
      if (entry.changes.length) {
        this.history.unshift(entry);
        if (this.history.length > 50) this.history.length = 50;
        this.saveHistory();
      }
    }
  },

  // Undo the newest `count` entries; returns them
  undo(count = 1) {
    const entries = this.history.splice(0, count);
    for (const entry of entries) {
      for (const c of [...entry.changes].reverse()) {
        const cols = SYNCED_TABLES[c.table];
        if (c.before) {
          const row = { ...c.before, updated_at: this.stamp() };
          this.db.run(
            `INSERT OR REPLACE INTO ${c.table}(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
            cols.map((k) => row[k] ?? null),
          );
        } else {
          this.db.run(`UPDATE ${c.table} SET deleted = 1, updated_at = ? WHERE id = ?`, [this.stamp(), c.id]);
        }
      }
    }
    this.saveHistory();
    if (entries.length) this.changed();
    return entries;
  },

  itemName(id) {
    return queryAll(this.db, "SELECT name FROM items WHERE id = ?", [id])[0]?.name || "post";
  },

  // Lists read many times per screen (accounts once per item and account) are
  // kept until anything is written: every write goes through run, exec or a
  // non-SELECT prepare, which empty the cache
  readCache: new Map(),
  watchWrites(db) {
    const clear = () => this.readCache.clear();
    for (const fn of ["run", "exec"]) {
      const orig = db[fn].bind(db);
      db[fn] = (...args) => { clear(); return orig(...args); };
    }
    const prepare = db.prepare.bind(db);
    db.prepare = (sql, ...rest) => { if (!/^\s*SELECT\b/i.test(sql)) clear(); return prepare(sql, ...rest); };
  },
  cached(key, read) {
    if (!this.readCache.has(key)) this.readCache.set(key, read());
    return this.readCache.get(key);
  },

  changed() {
    this.readCache.clear();
    this.priceCache = null;
    this.persist();
    if (this.onChange) this.onChange();
  },

  // Merge another database file (from Dropbox or an imported file)
  mergeBytes(bytes) {
    const other = new this.SQL.Database(bytes);
    try {
      ensureSchema(other);
      const result = mergeDatabases(this.db, other);
      if (result.changed) {
        this.priceCache = null;
        this.persist();
      }
      return result;
    } finally {
      other.close();
    }
  },

  // Make a backup the current state on every device: its rows get fresh
  // timestamps (so they win the next sync) and rows it doesn't have are deleted
  restoreFrom(bytes) {
    // Older undo steps would fight the restored state; the pre-restore backup
    // is the way back instead
    this.history = [];
    this.saveHistory();
    const backup = new this.SQL.Database(bytes);
    ensureSchema(backup);
    this.db.exec("BEGIN");
    try {
      for (const [table, cols] of Object.entries(SYNCED_TABLES)) {
        const keep = new Set();
        const insert = this.db.prepare(
          `INSERT OR REPLACE INTO ${table}(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
        );
        for (const row of queryAll(backup, `SELECT * FROM ${table}`)) {
          keep.add(row.id);
          row.updated_at = this.stamp();
          insert.run(cols.map((c) => row[c] ?? null));
        }
        insert.free();
        for (const { id } of queryAll(this.db, `SELECT id FROM ${table} WHERE deleted = 0`)) {
          if (!keep.has(id)) {
            this.db.run(`UPDATE ${table} SET deleted = 1, updated_at = ? WHERE id = ?`, [this.stamp(), id]);
          }
        }
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      backup.close();
    }
    this.changed();
    return this.persistNow();
  },

  items() {
    return this.cached("items", () => queryAll(
      this.db,
      "SELECT * FROM items WHERE deleted = 0",
    ).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "income" ? -1 : 1)
      || nbCompare(a.category, b.category) || nbCompare(a.subcategory, b.subcategory) || byName(a, b))).map((r) => ({ ...r }));
  },

  item(id) {
    return queryAll(this.db, "SELECT * FROM items WHERE id = ?", [id])[0] || null;
  },

  saveItem(item) {
    const exists = item.id && this.item(item.id);
    const id = item.id || crypto.randomUUID();
    this.remember(exists ? `Endret «${item.name.trim()}»` : `Ny post «${item.name.trim()}»`, [["items", id]]);
    // Fields the caller leaves out keep their stored value
    item = { ...(exists || {}), ...item, id };
    const once = !item.interval_days && item.once_date ? item.once_date : null;
    const row = {
      id,
      kind: item.kind,
      name: item.name.trim(),
      category: (item.category || "").trim(),
      subcategory: (item.subcategory || "").trim(),
      type: item.type,
      amount: item.amount || 0,
      sort: item.sort || 0,
      person_id: item.person_id || null,
      private: item.person_id && item.private ? 1 : 0,
      due_day: item.interval_days || once ? null : item.due_day || null,
      due_month: item.frequency > 1 && !item.interval_days && !once ? item.due_month || null : null,
      interval_days: item.interval_days || null,
      anchor_date: item.interval_days ? item.anchor_date || null : null,
      once_date: once,
      frequency: once ? 1 : item.frequency || 1,
      end_ym: item.end_ym || null,
      review: item.review ? 1 : 0,
      reviewed_at: item.reviewed_at || null,
      account_id: item.account_id || null,
      pay_method: item.kind === "expense" ? item.pay_method || null : null,
      card_id: item.kind === "expense" && item.pay_method === "kort" ? item.card_id || null : null,
      mode: item.kind === "expense" ? itemMode(item) : null,
      unsure: item.unsure ? 1 : 0,
      currency: item.currency && item.currency !== "NOK" ? item.currency : null,
      note: String(item.note || "").trim() || null,
      sealed: null,
      updated_at: this.stamp(),
      deleted: 0,
    };
    const cols = SYNCED_TABLES.items;
    this.db.run(
      `INSERT OR REPLACE INTO items(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
      cols.map((c) => row[c]),
    );
    this.changed();
    return row.id;
  },

  setDeleted(id, deleted) {
    this.remember(`${deleted ? "Slettet" : "Gjenopprettet"} «${this.itemName(id)}»`, [["items", id]]);
    this.db.run("UPDATE items SET deleted = ?, updated_at = ? WHERE id = ?", [
      deleted ? 1 : 0, this.stamp(), id,
    ]);
    this.changed();
  },

  // Two items made one: everything on `fromId` (purchases, bank transactions,
  // invoices, bank rules, loans, typed-in amounts, earmarks) moves to `toId`,
  // and `fromId` is deleted. A month typed in on both is added up. One undo step.
  mergeItems(fromId, toId, label) {
    if (!fromId || !toId || fromId === toId) return;
    const moved = ["purchases", "transactions", "invoices", "import_rules", "loans"];
    const rows = moved.flatMap((t) => queryAll(this.db, `SELECT id FROM ${t} WHERE item_id = ? AND deleted = 0`, [fromId]).map((r) => [t, r.id]));
    const acts = queryAll(this.db, "SELECT * FROM actuals WHERE item_id = ? AND deleted = 0", [fromId]);
    const newId = (a) => `${toId}:${a.pay_date || a.ym}`;
    const marks = this.setting("earmarks") || {};
    const marked = Object.keys(marks).filter((k) => marks[k] === fromId);
    this.remember(label, [["items", fromId], ...rows, ...acts.flatMap((a) => [["actuals", a.id], ["actuals", newId(a)]]),
      ...(marked.length ? [["settings", "earmarks"]] : [])]);
    const now = this.stamp();
    for (const t of moved) this.db.run(`UPDATE ${t} SET item_id = ?, updated_at = ? WHERE item_id = ? AND deleted = 0`, [toId, now, fromId]);
    for (const a of acts) {
      const there = queryAll(this.db, "SELECT amount FROM actuals WHERE id = ? AND deleted = 0", [newId(a)])[0];
      const amount = there && there.amount !== null && a.amount !== null ? there.amount + a.amount : there?.amount ?? a.amount;
      this.db.run(`INSERT OR REPLACE INTO actuals(id, item_id, ym, pay_date, amount, updated_at, deleted) VALUES(?, ?, ?, ?, ?, ?, 0)`,
        [newId(a), toId, a.ym, a.pay_date || null, amount, now]);
      this.db.run("UPDATE actuals SET deleted = 1, updated_at = ? WHERE id = ?", [now, a.id]);
    }
    if (marked.length) {
      const next = { ...marks };
      for (const k of marked) next[k] = toId;
      this.db.run("INSERT OR REPLACE INTO settings(id, value, sealed, updated_at, deleted) VALUES('earmarks', ?, NULL, ?, 0)", [JSON.stringify(next), now]);
    }
    this.db.run("UPDATE items SET deleted = 1, updated_at = ? WHERE id = ?", [now, fromId]);
    this.changed();
  },

  // item_id -> amount for one month. Single payments of weekly/biweekly items
  // are in map.payments: item_id -> Map(day of month -> amount)
  actualsFor(ym) {
    const c = this.cached(`actuals:${ym}`, () => this.readActuals(ym));
    const map = new Map(c);
    map.payments = new Map([...c.payments].map(([k, v]) => [k, new Map(v)]));
    map.purchases = new Map([...c.purchases].map(([k, v]) => [k, { ...v }]));
    map.source = new Map(c.source);
    map.computed = new Map(c.computed);
    return map;
  },
  readActuals(ym) {
    const map = new Map();
    map.payments = new Map();
    const overrides = [];
    for (const r of queryAll(
      this.db,
      "SELECT item_id, pay_date, amount FROM actuals WHERE ym = ? AND deleted = 0",
      [ym],
    )) {
      if (r.pay_date) {
        if (!map.payments.has(r.item_id)) map.payments.set(r.item_id, new Map());
        map.payments.get(r.item_id).set(Number(r.pay_date.slice(8)), r.amount);
      } else {
        overrides.push(r);
      }
    }
    // Typed in > the month's invoices > bank transactions paying no invoice (amounts.js)
    const month = monthAmounts({
      overrides,
      invoices: queryAll(this.db, "SELECT item_id, amount FROM invoices WHERE ym = ? AND deleted = 0", [ym]),
      transactions: queryAll(this.db, "SELECT id, item_id, amount FROM transactions WHERE ym = ? AND deleted = 0", [ym]),
      allocated: new Map(queryAll(this.db,
        `SELECT a.tx_id, SUM(a.amount) AS amount FROM allocations a JOIN transactions t ON t.id = a.tx_id
         WHERE t.ym = ? AND t.deleted = 0 AND a.deleted = 0 GROUP BY a.tx_id`, [ym]).map((r) => [r.tx_id, r.amount])),
      kinds: new Map(queryAll(this.db, "SELECT id, kind FROM items").map((r) => [r.id, r.kind])),
    });
    for (const [id, amount] of month.amounts) map.set(id, amount);
    map.source = month.source; // item id -> "manual" | "invoices" | "bank"
    map.computed = month.computed; // what invoices and the bank give, also under an amount typed in
    // Spending items: the sum of the month's purchases is the actual amount.
    // A bill's entered amount wins; purchases on it (older receipts) count only without one.
    map.purchases = new Map(); // item_id -> { sum, count }
    const modes = new Map(queryAll(this.db, "SELECT * FROM items").map((it) => [it.id, itemMode(it)]));
    for (const r of queryAll(
      this.db,
      "SELECT item_id, SUM(amount) AS sum, COUNT(*) AS count FROM purchases WHERE ym = ? AND deleted = 0 GROUP BY item_id",
      [ym],
    )) {
      map.purchases.set(r.item_id, { sum: r.sum, count: r.count });
      if (modes.get(r.item_id) !== "bill" || !map.has(r.item_id)) map.set(r.item_id, r.sum);
    }
    return map;
  },

  // Invoices read from bills (invoice.js), all of them: there are few
  invoices() {
    return this.cached("invoices", () => queryAll(this.db, "SELECT * FROM invoices WHERE deleted = 0 ORDER BY ym, id"))
      .map((r) => ({ ...r }));
  },

  saveInvoice(row) {
    row = typeof sealInvoiceIds === "function" ? sealInvoiceIds(row) : row;
    this.remember(`Faktura for «${this.itemName(row.item_id)}»`, [["invoices", row.id]]);
    this.db.run(
      `INSERT OR REPLACE INTO invoices(id, item_id, creditor, invoice_no, kid, period_start, period_end, due, ym, amount, doc, part, autopay, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [row.id, row.item_id, row.creditor, row.invoice_no || null, row.kid || null, row.period_start || null,
        row.period_end || null, row.due || null, row.ym, Math.round(row.amount), row.doc || null, row.part || null, row.autopay ? 1 : 0, this.stamp()],
    );
    this.changed();
  },

  deleteInvoice(id) {
    this.remember("Slettet faktura", [["invoices", id]]);
    this.db.run("UPDATE invoices SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.changed();
  },

  // Bank transactions of bills and income (the month's amount, amounts.js)
  transactions() {
    return this.cached("transactions", () => queryAll(this.db, "SELECT * FROM transactions WHERE deleted = 0 ORDER BY date, id"))
      .map((r) => ({ ...r }));
  },

  // The same payment from a CSV file and the bank feed can have different
  // texts: same account, date and amount is taken as the same. Returns the id used
  saveTransaction(row) {
    const owner = typeof sealOwner === "function" ? sealOwner(null, row.item_id) : null;
    if (owner) row = { ...row, id: privId(row.id, owner) };
    const same = row.account_id ? queryAll(this.db,
      "SELECT id FROM transactions WHERE deleted = 0 AND account_id = ? AND date = ? AND amount = ? AND id <> ?",
      [row.account_id, row.date, row.amount, row.id])[0] : null;
    const id = same?.id || row.id;
    const old = queryAll(this.db, "SELECT * FROM transactions WHERE id = ? AND deleted = 0", [id])[0];
    this.remember("Transaksjon fra banken", [["transactions", id]]);
    this.db.run(
      `INSERT OR REPLACE INTO transactions(id, date, ym, item_id, amount, account_id, counterparty, kid, text, manual, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, row.date, row.date.slice(0, 7), row.item_id, Math.round(row.amount), row.account_id || old?.account_id || null,
        row.counterparty || old?.counterparty || null, row.kid || old?.kid || null, String(row.text || "").slice(0, 80),
        row.manual ?? old?.manual ?? 0, this.stamp()],
    );
    this.changed();
    return id;
  },

  setTransactionManual(id, manual) {
    this.remember("Fordeling av betaling", [["transactions", id]]);
    this.db.run("UPDATE transactions SET manual = ?, updated_at = ? WHERE id = ?", [manual ? 1 : 0, this.stamp(), id]);
    this.changed();
  },

  // Payments: which part of a bank transaction covers which invoice
  allocations() {
    return this.cached("allocations", () => queryAll(this.db, "SELECT * FROM allocations WHERE deleted = 0 ORDER BY tx_date, id"))
      .map((r) => ({ ...r }));
  },

  saveAllocation(row) {
    const id = `${row.tx_id}|${row.invoice_id}`;
    this.remember("Betaling av faktura", [["allocations", id]]);
    this.db.run(
      `INSERT OR REPLACE INTO allocations(id, tx_id, tx_date, invoice_id, amount, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, 0)`,
      [id, row.tx_id, row.tx_date, row.invoice_id, Math.round(row.amount), this.stamp()],
    );
    this.changed();
  },

  // Money given to someone who shops for you (advance.js)
  advances() {
    return queryAll(this.db, "SELECT * FROM advances WHERE deleted = 0 ORDER BY date, id");
  },

  saveAdvance(row) {
    const id = row.id || crypto.randomUUID();
    this.remember(row.id ? `Forskudd til ${row.name}` : `Nytt forskudd til ${row.name} (${row.amount} kr)`, [["advances", id]]);
    this.db.run(
      `INSERT OR REPLACE INTO advances(id, date, name, amount, account_id, person_id, counterparty, tx_id, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, row.date, (row.name || "").trim(), Math.round(row.amount), row.account_id || null, row.person_id || null,
        row.counterparty || null, row.tx_id || null, this.stamp()],
    );
    this.changed();
    return id;
  },

  // The advance and what was done with it; its purchases stay, without it
  deleteAdvance(id) {
    const moves = queryAll(this.db, "SELECT id FROM advance_moves WHERE advance_id = ? AND deleted = 0", [id]);
    const bought = queryAll(this.db, "SELECT id FROM purchases WHERE advance_id = ? AND deleted = 0", [id]);
    this.remember("Slettet forskudd", [["advances", id], ...moves.map((m) => ["advance_moves", m.id]), ...bought.map((p) => ["purchases", p.id])]);
    this.db.run("UPDATE advances SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.db.run("UPDATE advance_moves SET deleted = 1, updated_at = ? WHERE advance_id = ? AND deleted = 0", [this.stamp(), id]);
    this.db.run("UPDATE purchases SET advance_id = NULL, updated_at = ? WHERE advance_id = ? AND deleted = 0", [this.stamp(), id]);
    this.changed();
  },

  advanceMoves() {
    return queryAll(this.db, "SELECT * FROM advance_moves WHERE deleted = 0 ORDER BY date, id");
  },

  saveAdvanceMove(row) {
    const id = row.id || crypto.randomUUID();
    this.remember({ back: "Tilbake fra forskudd", cash: "Fått kontant tilbake", paid: "Betalt tilbake" }[row.kind] || "Forskudd", [["advance_moves", id]]);
    this.db.run(
      `INSERT OR REPLACE INTO advance_moves(id, advance_id, date, kind, amount, tx_id, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, row.advance_id, row.date, row.kind, Math.round(row.amount), row.tx_id || null, this.stamp()],
    );
    this.changed();
    return id;
  },

  deleteAllocation(id) {
    this.remember("Fjernet betaling", [["allocations", id]]);
    this.db.run("UPDATE allocations SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.changed();
  },

  // One payment of a weekly/biweekly item; amount null clears it
  setPayment(itemId, payDate, amount) {
    this.remember(`Utbetaling ${payDate.slice(8)}.${payDate.slice(5, 7)}. for «${this.itemName(itemId)}»`,
      [["actuals", `${itemId}:${payDate}`]]);
    this.db.run(
      `INSERT OR REPLACE INTO actuals(id, item_id, ym, pay_date, amount, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, ?)`,
      [`${itemId}:${payDate}`, itemId, payDate.slice(0, 7), payDate, amount, this.stamp(), amount === null ? 1 : 0],
    );
    this.changed();
  },

  // amount null clears the entry (fixed items fall back to their budget)
  setActual(itemId, ym, amount) {
    this.remember(`Beløp ${ym.slice(5)}/${ym.slice(0, 4)} for «${this.itemName(itemId)}»`,
      [["actuals", `${itemId}:${ym}`]]);
    this.db.run(
      `INSERT OR REPLACE INTO actuals(id, item_id, ym, amount, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?)`,
      [`${itemId}:${ym}`, itemId, ym, amount, this.stamp(), amount === null ? 1 : 0],
    );
    this.changed();
  },

  // item_id -> price changes sorted by month (cached until the next write)
  priceCache: null,
  priceChanges() {
    if (!this.priceCache) {
      this.priceCache = new Map();
      for (const c of queryAll(
        this.db,
        "SELECT * FROM price_changes WHERE deleted = 0 ORDER BY from_ym",
      )) {
        if (!this.priceCache.has(c.item_id)) this.priceCache.set(c.item_id, []);
        this.priceCache.get(c.item_id).push(c);
      }
    }
    return this.priceCache;
  },

  priceChangesFor(itemId) {
    return this.priceChanges().get(itemId) || [];
  },

  // One change per item and month: a new amount for the same month replaces it
  setPriceChange(itemId, fromYm, amount) {
    this.remember(`Prisendring for «${this.itemName(itemId)}»`, [["price_changes", `${itemId}:${fromYm}`]]);
    this.db.run(
      `INSERT OR REPLACE INTO price_changes(id, item_id, from_ym, amount, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, 0)`,
      [`${itemId}:${fromYm}`, itemId, fromYm, amount, this.stamp()],
    );
    this.changed();
  },

  deletePriceChange(id) {
    this.remember(`Fjernet prisendring for «${this.itemName(id.split(":")[0])}»`, [["price_changes", id]]);
    this.db.run("UPDATE price_changes SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.changed();
  },

  people() {
    return this.cached("people", () => queryAll(this.db, "SELECT * FROM people WHERE deleted = 0").sort(byName))
      .map((r) => ({ ...r }));
  },

  savePerson(person) {
    const id = person.id || crypto.randomUUID();
    this.remember(person.id ? `Endret navn til ${person.name.trim()}` : `Ny person ${person.name.trim()}`, [["people", id]]);
    this.db.run(
      "INSERT OR REPLACE INTO people(id, name, sort, updated_at, deleted) VALUES(?, ?, ?, ?, 0)",
      [id, person.name.trim(), person.sort || 0, this.stamp()],
    );
    this.changed();
    return id;
  },

  // Items of a deleted person become shared, so nothing disappears
  deletePerson(id) {
    const owned = queryAll(this.db, "SELECT id FROM items WHERE person_id = ?", [id]).map((r) => ["items", r.id]);
    const name = queryAll(this.db, "SELECT name FROM people WHERE id = ?", [id])[0]?.name || "person";
    this.remember(`Fjernet ${name}`, [["people", id], ...owned]);
    const now = this.stamp();
    this.db.run("UPDATE people SET deleted = 1, updated_at = ? WHERE id = ?", [now, id]);
    this.db.run("UPDATE items SET person_id = NULL, updated_at = ? WHERE person_id = ?", [now, id]);
    this.changed();
  },

  // Accounts with their type: spending (everyday), bills, or savings. Older
  // rows only have the `spending` flag, which is still written for old app copies.
  accounts() {
    const order = { spending: 0, bills: 1, savings: 2, credit: 3 };
    return this.cached("accounts", () => queryAll(this.db, "SELECT * FROM accounts WHERE deleted = 0")
      .map((a) => ({ ...a, type: a.type || (a.spending ? "spending" : "bills") }))
      .sort((a, b) => order[a.type] - order[b.type] || byName(a, b))).map((a) => ({ ...a }));
  },

  saveAccount(account) {
    const id = account.id || crypto.randomUUID();
    const type = account.type || (account.spending ? "spending" : "bills");
    this.remember(account.id ? `Endret konto ${account.name.trim()}` : `Ny konto ${account.name.trim()}`, [["accounts", id]]);
    this.db.run(
      `INSERT OR REPLACE INTO accounts(id, name, person_id, spending, number, type, hidden, sort, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, account.name.trim(), account.person_id || null, type === "spending" ? 1 : 0, account.number || null, type,
        account.hidden ? 1 : 0, account.sort || 0, this.stamp()],
    );
    this.changed();
    return id;
  },

  // Items on a deleted account go back to the spending account
  deleteAccount(id) {
    const used = queryAll(this.db, "SELECT id FROM items WHERE account_id = ?", [id]).map((r) => ["items", r.id]);
    const name = queryAll(this.db, "SELECT name FROM accounts WHERE id = ?", [id])[0]?.name || "konto";
    this.remember(`Fjernet konto ${name}`, [["accounts", id], ...used]);
    const now = this.stamp();
    this.db.run("UPDATE accounts SET deleted = 1, updated_at = ? WHERE id = ?", [now, id]);
    this.db.run("UPDATE items SET account_id = NULL, updated_at = ? WHERE account_id = ?", [now, id]);
    this.db.run("UPDATE cards SET account_id = NULL, updated_at = ? WHERE account_id = ?", [now, id]);
    this.changed();
  },

  cards() {
    return queryAll(this.db, "SELECT * FROM cards WHERE deleted = 0").sort(byName);
  },

  // Items paid with the card follow the card's account, so «Igjen til neste
  // utbetaling» counts them on the right account
  saveCard(card) {
    const id = card.id || crypto.randomUUID();
    const items = queryAll(this.db, "SELECT id FROM items WHERE card_id = ? AND deleted = 0", [id]);
    this.remember(card.id ? `Endret kort ${card.name.trim()}` : `Nytt kort ${card.name.trim()}`,
      [["cards", id], ...items.map((r) => ["items", r.id])]);
    const now = this.stamp();
    this.db.run(
      `INSERT OR REPLACE INTO cards(id, name, bank, account_id, last4, sort, updated_at, deleted)
       VALUES(?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, card.name.trim(), (card.bank || "").trim(), card.account_id || null, card.last4 || null, card.sort || 0, now],
    );
    this.db.run("UPDATE items SET account_id = ?, updated_at = ? WHERE card_id = ? AND deleted = 0 AND COALESCE(account_id, '') <> COALESCE(?, '')",
      [card.account_id || null, now, id, card.account_id || null]);
    this.changed();
    return id;
  },

  // Items paid with a deleted card keep «bankkort», without a card
  deleteCard(id) {
    const used = queryAll(this.db, "SELECT id FROM items WHERE card_id = ?", [id]).map((r) => ["items", r.id]);
    const name = queryAll(this.db, "SELECT name FROM cards WHERE id = ?", [id])[0]?.name || "kort";
    this.remember(`Fjernet kort ${name}`, [["cards", id], ...used]);
    const now = this.stamp();
    this.db.run("UPDATE cards SET deleted = 1, updated_at = ? WHERE id = ?", [now, id]);
    this.db.run("UPDATE items SET card_id = NULL, updated_at = ? WHERE card_id = ?", [now, id]);
    this.changed();
  },

  goals() {
    return queryAll(this.db, "SELECT * FROM goals WHERE deleted = 0").sort(byName);
  },

  saveGoal(goal, label) {
    const id = goal.id || crypto.randomUUID();
    this.remember(label || (goal.id ? `Endret sparemål «${goal.name.trim()}»` : `Nytt sparemål «${goal.name.trim()}»`), [["goals", id]]);
    const cols = SYNCED_TABLES.goals;
    const row = {
      id, name: goal.name.trim(), target: goal.target || 0, saved: goal.saved || 0,
      monthly: goal.monthly || 0, deadline: goal.deadline || null, person_id: goal.person_id || null,
      account_id: goal.account_id || null,
      sort: goal.sort || 0, updated_at: this.stamp(), deleted: 0,
    };
    this.db.run(`INSERT OR REPLACE INTO goals(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
      cols.map((c) => row[c]));
    this.changed();
    return id;
  },

  // Things owned, for net worth (worth.js)
  assets() {
    return this.cached("assets", () => queryAll(this.db, "SELECT * FROM assets WHERE deleted = 0").sort(byName)).map((r) => ({ ...r }));
  },

  saveAsset(asset, label) {
    const id = asset.id || crypto.randomUUID();
    this.remember(label || (asset.id ? `Endret «${asset.name.trim()}»` : `Ny eiendel «${asset.name.trim()}»`), [["assets", id]]);
    const cols = SYNCED_TABLES.assets;
    const row = { id, name: asset.name.trim(), value: Math.round(asset.value || 0), value_date: asset.value_date || null,
      sort: asset.sort || 0, updated_at: this.stamp(), deleted: 0 };
    this.db.run(`INSERT OR REPLACE INTO assets(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`, cols.map((c) => row[c]));
    this.changed();
    return id;
  },

  deleteAsset(id) {
    const name = queryAll(this.db, "SELECT name FROM assets WHERE id = ?", [id])[0]?.name || "eiendel";
    this.remember(`Slettet «${name}»`, [["assets", id]]);
    this.db.run("UPDATE assets SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.changed();
  },

  // Loans and debt (loans.js)
  loans() {
    return this.cached("loans", () => queryAll(this.db, "SELECT * FROM loans WHERE deleted = 0").sort(byName)).map((r) => ({ ...r }));
  },

  saveLoan(loan, label) {
    const id = loan.id || crypto.randomUUID();
    this.remember(label || (loan.id ? `Endret lån «${loan.name.trim()}»` : `Nytt lån «${loan.name.trim()}»`), [["loans", id]]);
    const cols = SYNCED_TABLES.loans;
    const row = {
      id, name: loan.name.trim(), kind: loan.kind === "serial" ? "serial" : "annuity", balance: Math.round(loan.balance || 0),
      balance_ym: loan.balance_ym, rate: Number(loan.rate) || 0, end_ym: loan.end_ym, fee: Math.round(loan.fee || 0),
      original: loan.original ? Math.round(loan.original) : null, item_id: loan.item_id || null, person_id: loan.person_id || null,
      sort: loan.sort || 0, updated_at: this.stamp(), deleted: 0,
    };
    this.db.run(`INSERT OR REPLACE INTO loans(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`, cols.map((c) => row[c]));
    this.changed();
    return id;
  },

  deleteLoan(id) {
    const name = queryAll(this.db, "SELECT name FROM loans WHERE id = ?", [id])[0]?.name || "lån";
    this.remember(`Slettet lån «${name}»`, [["loans", id]]);
    this.db.run("UPDATE loans SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.changed();
  },

  deleteGoal(id) {
    const name = queryAll(this.db, "SELECT name FROM goals WHERE id = ?", [id])[0]?.name || "sparemål";
    this.remember(`Slettet sparemål «${name}»`, [["goals", id]]);
    this.db.run("UPDATE goals SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.changed();
  },

  // Money put into a goal: the goal and a deposit event, one undo step.
  // Returns the event (extra fields such as points come from `event`).
  depositGoal(goal, amount, label, event = {}) {
    let ev;
    this.batch(label, () => {
      this.saveGoal({ ...goal, saved: goal.saved + amount }, label);
      ev = this.addEvent({ kind: "deposit", ref: goal.id, amount, ...event });
    });
    return ev;
  },

  events({ kind = null, after = null, ref = null } = {}) {
    const where = ["deleted = 0"];
    const params = [];
    if (kind) { where.push("kind = ?"); params.push(kind); }
    if (after) { where.push("date > ?"); params.push(after); }
    if (ref) { where.push("ref = ?"); params.push(ref); }
    return queryAll(this.db, `SELECT * FROM events WHERE ${where.join(" AND ")} ORDER BY date DESC, updated_at DESC`, params);
  },

  event(id) {
    return queryAll(this.db, "SELECT * FROM events WHERE id = ? AND deleted = 0", [id])[0] || null;
  },

  // Adds an event; one with a fixed id that already exists is left alone
  // (returns null), so two devices doing the same thing count it once.
  addEvent(e, label) {
    const id = e.id || crypto.randomUUID();
    if (this.event(id)) return null;
    this.remember(label || "Hendelse", [["events", id]]);
    const row = {
      id, date: e.date || isoToday(), kind: e.kind, ref: e.ref ?? null, amount: Math.round(e.amount || 0),
      points: Math.round(e.points || 0), updated_at: this.stamp(), deleted: 0,
    };
    const cols = SYNCED_TABLES.events;
    this.db.run(`INSERT OR REPLACE INTO events(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
      cols.map((c) => row[c]));
    this.changed();
    return row;
  },

  rewards() {
    return queryAll(this.db, "SELECT * FROM rewards WHERE deleted = 0 ORDER BY claimed_at IS NOT NULL, points, name COLLATE NOCASE");
  },

  saveReward(r, label) {
    const id = r.id || crypto.randomUUID();
    this.remember(label || (r.id ? `Endret premie «${r.name}»` : `Ny premie «${r.name}»`), [["rewards", id]]);
    const row = { id, name: r.name.trim(), points: Math.max(0, Math.round(r.points || 0)), repeat: r.repeat ? 1 : 0,
      claimed_at: r.claimed_at || null, sort: r.sort || 0, updated_at: this.stamp(), deleted: 0 };
    const cols = SYNCED_TABLES.rewards;
    this.db.run(`INSERT OR REPLACE INTO rewards(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
      cols.map((c) => row[c]));
    this.changed();
    return id;
  },

  deleteReward(id) {
    const name = queryAll(this.db, "SELECT name FROM rewards WHERE id = ?", [id])[0]?.name || "premie";
    this.remember(`Slettet premie «${name}»`, [["rewards", id]]);
    this.db.run("UPDATE rewards SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), id]);
    this.changed();
  },

  points() {
    return queryAll(this.db, "SELECT COALESCE(SUM(points), 0) AS p FROM events WHERE deleted = 0")[0].p;
  },

  // The receipt image landed in Dropbox. Not an undo step: the image stays
  setReceiptImage(receiptId, path) {
    this.db.run("UPDATE purchases SET image_path = ?, updated_at = ? WHERE receipt_id = ? AND deleted = 0",
      [path, this.stamp(), receiptId]);
    this.changed();
  },

  // id: the bank text (also for a locked person's rule, whose stored id is opaque)
  importRules() {
    return queryAll(this.db, "SELECT id, item_id, pattern FROM import_rules WHERE deleted = 0")
      .map((r) => ({ id: r.pattern ?? r.id, item_id: r.item_id }));
  },

  // `person`: whose private the rule is, if not the target item's owner
  setImportRule(pattern, itemId, person = null) {
    const owner = typeof sealOwner === "function" ? sealOwner(person, itemId) : null;
    const id = owner ? privId(pattern, owner) : pattern;
    // The rule under its other id (it changed between private and shared) goes
    const other = queryAll(this.db, "SELECT id FROM import_rules WHERE deleted = 0 AND id <> ? AND (id = ? OR pattern = ?)", [id, pattern, pattern]);
    this.remember("Importregel", [["import_rules", id], ...other.map((r) => ["import_rules", r.id])]);
    for (const r of other) this.db.run("UPDATE import_rules SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), r.id]);
    this.db.run("INSERT OR REPLACE INTO import_rules(id, item_id, pattern, updated_at, deleted) VALUES(?, ?, ?, ?, 0)",
      [id, itemId, id === pattern ? null : pattern, this.stamp()]);
    this.changed();
  },

  // A bank rule taken away (also under its private id)
  deleteImportRule(pattern) {
    const rows = queryAll(this.db, "SELECT id FROM import_rules WHERE deleted = 0 AND (id = ? OR pattern = ?)", [pattern, pattern]);
    if (!rows.length) return;
    this.remember("Slettet importregel", rows.map((r) => ["import_rules", r.id]));
    for (const r of rows) this.db.run("UPDATE import_rules SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), r.id]);
    this.changed();
  },

  // Rules taken away without an undo step (a repair when the app opens)
  dropImportRules(patterns) {
    const set = new Set(patterns);
    const rows = queryAll(this.db, "SELECT id, pattern FROM import_rules WHERE deleted = 0").filter((r) => set.has(r.pattern ?? r.id));
    if (!rows.length) return 0;
    for (const r of rows) this.db.run("UPDATE import_rules SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), r.id]);
    this.changed();
    return rows.length;
  },

  // The earliest month a bank transaction is stored for
  firstTransactionYm() {
    return queryAll(this.db, "SELECT MIN(ym) AS ym FROM transactions WHERE deleted = 0")[0]?.ym || null;
  },

  // Purchases, newest first. ym optional; filter by item optional
  purchases({ ym = null, itemId = null, after = null } = {}) {
    const where = ["deleted = 0"];
    const params = [];
    if (ym) { where.push("ym = ?"); params.push(ym); }
    if (itemId) { where.push("item_id = ?"); params.push(itemId); }
    if (after) { where.push("date > ?"); params.push(after); }
    return queryAll(this.db,
      `SELECT * FROM purchases WHERE ${where.join(" AND ")} ORDER BY date DESC, updated_at DESC`, params);
  },

  // New line data on purchase rows (e.g. tags added later); one undo step with `label`
  setPurchaseLines(changes, label) {
    this.remember(label, changes.map((c) => ["purchases", c.id]));
    for (const c of changes) {
      this.db.run("UPDATE purchases SET lines = ?, updated_at = ? WHERE id = ?", [JSON.stringify(c.lines), this.stamp(), c.id]);
    }
    this.changed();
  },

  // A purchase moved to another item; one undo step with `label`
  setPurchaseItem(id, itemId, label) {
    this.remember(label, [["purchases", id]]);
    this.db.run("UPDATE purchases SET item_id = ?, updated_at = ? WHERE id = ?", [itemId, this.stamp(), id]);
    this.changed();
  },

  receipt(receiptId) {
    return queryAll(this.db, "SELECT * FROM purchases WHERE receipt_id = ? AND deleted = 0", [receiptId]);
  },

  // Save one receipt/purchase as rows (one per item). Rows of the same
  // receipt that are no longer in the list are deleted. One undo step.
  saveReceipt(receiptId, rows, label) {
    const cols = SYNCED_TABLES.purchases;
    // A bank purchase of someone whose private items are locked: an opaque id
    const owner = typeof sealOwner === "function" && rows[0] ? sealOwner(rows[0].private_person, rows[0].item_id) : null;
    if (owner) {
      receiptId = privId(receiptId, owner);
      rows = rows.map((r) => (r.id ? { ...r, id: privId(r.id, owner) } : r));
    }
    const old = this.receipt(receiptId);
    const keep = new Set(rows.map((r) => r.id).filter(Boolean));
    const full = rows.map((r) => ({ ...r, id: r.id || crypto.randomUUID() }));
    this.remember(label, [...old.map((r) => ["purchases", r.id]), ...full.filter((r) => !old.some((o) => o.id === r.id)).map((r) => ["purchases", r.id])]);
    for (const o of old) {
      if (!keep.has(o.id)) this.db.run("UPDATE purchases SET deleted = 1, updated_at = ? WHERE id = ?", [this.stamp(), o.id]);
    }
    for (const r of full) {
      const row = {
        id: r.id, receipt_id: receiptId, date: r.date, ym: r.date.slice(0, 7), store: (r.store || "").trim(),
        item_id: r.item_id, amount: Math.round(r.amount), lines: r.lines ? JSON.stringify(r.lines) : null,
        source: r.source || "manual", image_path: r.image_path || null, account_id: r.account_id || null,
        card_id: r.card_id || null,
        // Kept when an edit doesn't say (the owner editing a private purchase)
        private_person: r.private_person !== undefined ? r.private_person || null : old.find((o) => o.id === r.id)?.private_person || null,
        advance_id: r.advance_id !== undefined ? r.advance_id || null : old.find((o) => o.id === r.id)?.advance_id || null,
        sealed: null, updated_at: this.stamp(), deleted: 0,
      };
      this.db.run(`INSERT OR REPLACE INTO purchases(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
        cols.map((c) => row[c]));
    }
    this.changed();
  },

  // A bank account's purchases made private to `person` (or shown to all
  // with null): those already fetched follow the choice. One undo step.
  setBankPurchasesPrivate(accountId, person, label) {
    const rows = queryAll(this.db, "SELECT id FROM purchases WHERE account_id = ? AND source = 'bank' AND deleted = 0 AND COALESCE(private_person, '') != ?",
      [accountId, person || ""]);
    if (!rows.length) return 0;
    this.remember(label, rows.map((r) => ["purchases", r.id]));
    this.db.run("UPDATE purchases SET private_person = ?, updated_at = ? WHERE account_id = ? AND source = 'bank' AND deleted = 0 AND COALESCE(private_person, '') != ?",
      [person || null, this.stamp(), accountId, person || ""]);
    this.changed();
    return rows.length;
  },

  deleteReceipt(receiptId, label) {
    const old = this.receipt(receiptId);
    if (!old.length) return;
    this.remember(label, old.map((r) => ["purchases", r.id]));
    this.db.run("UPDATE purchases SET deleted = 1, updated_at = ? WHERE receipt_id = ? AND deleted = 0", [this.stamp(), receiptId]);
    this.changed();
  },

  // Small synced values stored as JSON (null when unset)
  setting(id) {
    // The JSON text is kept, so each caller gets its own copy to change
    const value = this.cached(`setting:${id}`, () =>
      queryAll(this.db, "SELECT value FROM settings WHERE id = ? AND deleted = 0", [id])[0]?.value ?? null);
    return value === null ? null : JSON.parse(value);
  },

  // Every setting whose id starts with prefix: [{ id, value }], by id
  settingsWithPrefix(prefix) {
    return queryAll(this.db, "SELECT id, value FROM settings WHERE deleted = 0 AND id >= ? AND id < ? ORDER BY id", [prefix, `${prefix}\uffff`])
      .map((r) => ({ id: r.id, value: JSON.parse(r.value) }));
  },

  setSetting(id, value, label) {
    if (label) this.remember(label, [["settings", id]]);
    this.db.run(
      "INSERT OR REPLACE INTO settings(id, value, updated_at, deleted) VALUES(?, ?, ?, ?)",
      [id, JSON.stringify(value), this.stamp(), value === null ? 1 : 0],
    );
    this.changed();
  },

  categories(kind) {
    return queryAll(
      this.db,
      `SELECT DISTINCT category FROM items
       WHERE deleted = 0 AND sealed IS NULL AND kind = ? AND category != ''`,
      [kind],
    ).map((r) => r.category).sort(nbCompare);
  },

  subcategories(category) {
    return queryAll(
      this.db,
      `SELECT DISTINCT subcategory FROM items
       WHERE deleted = 0 AND sealed IS NULL AND category = ? AND subcategory != ''`,
      [category],
    ).map((r) => r.subcategory).sort(nbCompare);
  },
};

if (typeof module !== "undefined") {
  module.exports = { ensureSchema, mergeDatabases, queryAll, SYNCED_TABLES };
}
