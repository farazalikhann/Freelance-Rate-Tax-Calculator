/**
 * ui/export.js
 * ---------------------------------------------------------------------------
 * CSV export: builds a plain CSV file client-side and triggers a download
 * via a Blob URL — no library needed.
 *
 * PDF export: rather than pull in a PDF-generation library (against the
 * "no heavy libraries" constraint for a static, no-build-step app), this
 * uses the browser's native print-to-PDF via `window.print()`, driven by
 * a dedicated print stylesheet (see style.css's `@media print` block)
 * that hides the input form and chrome, leaving just the results. This is
 * a standard, dependency-free pattern and produces a real PDF via the
 * browser's own "Save as PDF" print destination.
 * ---------------------------------------------------------------------------
 */

import { t } from "../i18n/index.js";

function csvEscape(value) {
  var str = String(value);
  if (/[",\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function downloadBlob(content, filename, mimeType) {
  var blob = new Blob([content], { type: mimeType });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

/**
 * @param {import("../engine/types.js").EngineResult} result
 */
export function exportResultAsCSV(result) {
  var rows = [["Label", "Amount", "Currency"]];
  result.steps.forEach(function (step) {
    rows.push([t(step.label, "en"), step.value.toFixed(2), result.homeCurrency]);
  });
  rows.push([]);
  rows.push(["Effective tax rate", (result.effectiveTaxRate * 100).toFixed(2) + "%", ""]);
  rows.push(["Marginal tax rate", (result.marginalTaxRate * 100).toFixed(2) + "%", ""]);
  rows.push(["Tax year", result.taxYear === null ? "n/a (user-supplied rates)" : result.taxYear, ""]);
  rows.push(["Last verified", result.lastVerified === null ? "n/a" : result.lastVerified, ""]);

  var csv = rows.map(function (row) { return row.map(csvEscape).join(","); }).join("\r\n");
  downloadBlob(csv, "freelance-rate-calculation.csv", "text/csv;charset=utf-8;");
}

/**
 * Triggers the browser's print dialog, which offers "Save as PDF" as a
 * destination in every modern browser without any extra library.
 */
export function exportResultAsPDF() {
  window.print();
}
