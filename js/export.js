// Export to spreadsheet (CSV, one row per item and one column per month,
// like the Google Sheets version) and download/import of the database file.

const CSV_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Des"];

function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildCsv(year) {
  // One-offs only in their own year
  const items = budgetItems().filter((it) => !it.once_date || it.once_date.startsWith(String(year)));
  const months = CSV_MONTHS.map((_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const acts = months.map((ym) => Store.actualsFor(ym));
  const freqName = { 1: "Måned", 3: "Kvartal", 12: "År" };

  const rows = [[
    "Inntekt/utgift", "Hvem", "Kategori", "Underkategori", "Post", "Type", "Frekvens", "Dato",
    "Beløp", "Per mnd", ...CSV_MONTHS, `Sum ${year}`,
  ]];
  const sums = { income: Array(12).fill(0), expense: Array(12).fill(0) };
  const budget = { income: 0, expense: 0 };
  for (const it of items) {
    const values = acts.map((a, i) => actualOf(it, a, months[i]));
    values.forEach((v, i) => { sums[it.kind][i] += v ?? 0; });
    budget[it.kind] += monthly(it);
    rows.push([
      it.kind === "income" ? "Inntekt" : "Utgift",
      personName(it.person_id),
      it.category, it.subcategory, it.name,
      it.type === "fixed" ? "Fast" : "Variabel",
      it.once_date ? "Én gang"
        : it.interval_days ? (it.interval_days === 14 ? "Annenhver uke" : "Hver uke") : freqName[it.frequency] || it.frequency,
      dueLabel(it).replace(/^(trekkes|utbetales) /, ""),
      amountAt(it, todayYm()), monthly(it),
      ...values,
      values.reduce((s, v) => s + (v ?? 0), 0),
    ]);
  }
  const total = (arr) => arr.reduce((s, v) => s + v, 0);
  const pad = ["", "", "", "", "", "", "", ""];
  rows.push([]);
  rows.push(["Sum inntekter", ...pad.slice(1), "", budget.income, ...sums.income, total(sums.income)]);
  rows.push(["Sum utgifter", ...pad.slice(1), "", budget.expense, ...sums.expense, total(sums.expense)]);
  const left = sums.income.map((v, i) => v - sums.expense[i]);
  rows.push(["Til overs", ...pad.slice(1), "", budget.income - budget.expense, ...left, total(left)]);
  return rows.map((r) => r.map(csvCell).join(";")).join("\r\n");
}

function initExport({ getYm, onImported, showToast }) {
  document.getElementById("exportCsvBtn").addEventListener("click", () => {
    const year = getYm().slice(0, 4);
    // BOM so Excel reads æøå correctly; Google Sheets ignores it
    const blob = new Blob(["﻿", buildCsv(year)], { type: "text/csv;charset=utf-8" });
    downloadBlob(blob, `draupnir-budsjett-${year}.csv`);
  });
  document.getElementById("exportDbBtn").addEventListener("click", () => {
    const blob = new Blob([Store.exportBytes()], { type: "application/octet-stream" });
    downloadBlob(blob, "draupnir.sqlite");
  });
  const fileInput = document.getElementById("importDbFile");
  document.getElementById("importDbBtn").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    try {
      // Import merges (newest change wins) instead of overwriting
      const result = Store.mergeBytes(await openBytes(new Uint8Array(await file.arrayBuffer())));
      Store.changed();
      onImported();
      showToast(`Importert: ${result.changed} endringer`);
    } catch (e) {
      console.error(e);
      alert(`Kunne ikke lese filen: ${e.message}`);
    }
  });
}

if (typeof module !== "undefined") module.exports = { buildCsv };
