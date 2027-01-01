// Transfers from the payday checklist: «Overfør» sends the transfer between
// your own SpareBank 1 accounts (POST transfer/debit, through the server,
// which only passes it on). This moves real money, so:
//  - nothing is sent before you confirm the amount and both accounts;
//  - a transfer is never retried by itself;
//  - when the answer is unclear (no contact, a server error), the row says
//    to check the online bank instead of offering the button again;
//  - what was sent is kept per payday (paydaylist:<date>.sent) without an
//    undo step, so «Angre» can't bring the button back for a second send.

// The accounts this device can send from: spending accounts fetched with this
// device's SpareBank 1 login
function transferSources() {
  return myFeeds("sb1").filter(({ account }) => account.type === "spending" && !account.hidden)
    .map(({ account, feed }) => ({ account, number: account.number || feed.number }))
    .filter((s) => validAccountNumber(s.number));
}

function transferTarget(t) {
  const a = t.account;
  if (!a) return null;
  const number = a.number || bankFeed(a.id)?.number;
  return validAccountNumber(number) ? { account: a, number } : null;
}

// The source the income lands on, else the first
function transferSource(pay, sources) {
  return sources.find((s) => s.account.id === pay?.it?.account_id) || sources[0] || null;
}

// The body SpareBank 1 expects: amount as a decimal string, account numbers as digits
function sb1TransferBody({ amount, from, to, message }) {
  return {
    amount: (Math.round(amount * 100) / 100).toFixed(2),
    fromAccount: String(from).replace(/\D/g, ""),
    toAccount: String(to).replace(/\D/g, ""),
    currencyCode: "NOK",
    ...(message ? { message: message.slice(0, 40) } : {}),
  };
}

class TransferError extends Error {
  constructor(message, unsure = false) { super(message); this.unsure = unsure; }
}

// -> paymentId (or ""); throws TransferError (unsure: the bank may have it)
async function sb1Transfer(body) {
  if (typeof featureOn === "function" && !featureOn("transfers")) throw new TransferError("Overføringer er slått av under Oppsett → Funksjoner.");
  const conn = await sb1Conn();
  if (!conn) throw new TransferError("SpareBank 1 er ikke koblet til på denne enheten.");
  let res;
  try {
    res = await bankFetch("sb1/api/transfer/debit", { method: "POST", body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json" } });
  } catch (e) {
    // No answer: the request may or may not have reached the bank
    throw new TransferError(e.status ? e.message : "Fikk ikke svar fra banken.", !e.status);
  }
  if (res.ok) {
    const data = await res.json().catch(() => ({}));
    return data.paymentId || "";
  }
  const detail = await res.json().then((d) => (d.errors || []).map((x) => x.message || x.detail).filter(Boolean).join(" "))
    .catch(() => "");
  if (res.status === 401) throw new TransferError("SpareBank 1 avviste innloggingen. Logg inn på nytt under Oppsett → Bank.");
  if (res.status === 403) throw new TransferError(`SpareBank 1 tillot ikke overføringen${detail ? `: ${detail}` : "."} Har klienten din tilgang til overføringer i utviklerportalen?`);
  if (res.status >= 500) throw new TransferError(`SpareBank 1 svarte ${res.status}.`, true);
  throw new TransferError(`SpareBank 1 svarte ${res.status}${detail ? `: ${detail}` : "."}`);
}

let transferPending = false;

function openTransfer(t, pay, key) {
  // Turned off in Oppsett → Funksjoner: nothing can be sent from here
  if (typeof featureOn === "function" && !featureOn("transfers")) return;
  const sources = transferSources();
  const target = transferTarget(t);
  if (!target || !sources.length) return;
  const d = document.getElementById("transferDialog");
  const from = document.getElementById("trFrom");
  const amount = document.getElementById("trAmount");
  const message = document.getElementById("trMessage");
  const error = document.getElementById("trError");
  const send = document.getElementById("trSend");
  from.replaceChildren(...sources.filter((s) => s.number !== target.number).map((s) =>
    el("option", { value: s.account.id, text: `${accountLabel(s.account)} (${formatAccountNumber(s.number)})` })));
  if (!from.options.length) return;
  from.value = transferSource(pay, sources.filter((s) => s.number !== target.number)).account.id;
  amount.value = t.amount.toLocaleString("nb-NO");
  message.value = `Draupnir: ${t.name}`.slice(0, 40);
  document.getElementById("trTo").textContent = `${accountLabel(target.account)} (${formatAccountNumber(target.number)})`;
  error.hidden = true;
  send.disabled = false;
  const summary = () => {
    const v = parseAmount(amount.value);
    const s = sources.find((x) => x.account.id === from.value);
    send.textContent = v > 0 ? `Overfør ${kr(v)}` : "Overfør";
    document.getElementById("trSummary").textContent = v > 0 && s
      ? `${kr(v)} går fra ${accountLabel(s.account)} til ${accountLabel(target.account)} med en gang. Det kan ikke angres i appen.` : "";
  };
  amount.oninput = summary;
  from.onchange = summary;
  summary();
  send.onclick = async () => {
    if (transferPending) return;
    const v = parseAmount(amount.value);
    if (!(v > 0)) { amount.classList.add("invalid"); return; }
    const s = sources.find((x) => x.account.id === from.value);
    transferPending = true;
    send.disabled = true;
    send.textContent = "Sender …";
    error.hidden = true;
    const mark = (entry) => {
      const state = Store.setting(key) || { done: [], dismissed: false };
      // No label: no undo step (undo can't take money back)
      // Ticked only when the bank said yes; an unclear answer stays for you to check
      const done = entry.ok ? [...new Set([...(state.done || []), t.key])] : state.done || [];
      Store.setSetting(key, { ...state, done,
        sent: { ...(state.sent || {}), [t.key]: { ...entry, amount: v, from: s.number, to: target.number, at: new Date().toISOString() } } });
    };
    try {
      const id = await sb1Transfer(sb1TransferBody({ amount: v, from: s.number, to: target.number, message: message.value.trim() }));
      mark({ id, ok: true });
      d.close();
      showToast(`Sendt til banken: ${kr(v)} til ${accountLabel(target.account)}`);
      render();
    } catch (e) {
      if (e.unsure) {
        mark({ id: null, ok: false, unsure: true });
        d.close();
        showToast("Usikkert om overføringen gikk. Sjekk nettbanken før du prøver igjen.");
        render();
      } else {
        error.textContent = e.message;
        error.hidden = false;
        send.disabled = false;
        summary();
      }
    } finally {
      transferPending = false;
    }
  };
  if (!d.open) d.showModal();
}

function initTransfer() {
  document.getElementById("trCancel").addEventListener("click", () => {
    if (!transferPending) document.getElementById("transferDialog").close();
  });
}
