/**
 * ui/render.js
 * ---------------------------------------------------------------------------
 * Pure-ish rendering functions: each takes an EngineResult (plus a locale
 * resolver) and writes to a known set of DOM nodes. No tax math lives here
 * — the waterfall derivation below is pure arithmetic on the ALREADY
 * guaranteed top-level CalcResult fields (grossRevenue, businessExpenses,
 * contributions[], incomeTax, regionalTax, otherTaxes[], netTakeHome), so it
 * works for any country module without needing new engine-level fields.
 * ---------------------------------------------------------------------------
 */

import { t } from "../i18n/index.js";

var LOCALE = "en";

// Maps a currency to the number-formatting locale that groups its digits
// correctly — INR uses lakh/crore grouping (1,00,000 not 100,000), which
// en-US formatting gets wrong. This is a small, self-contained correctness
// fix, distinct from the full multi-currency layer (live FX rates,
// caching, a currency selector) that's a later build stage.
var CURRENCY_LOCALE = { USD: "en-US", GBP: "en-GB", INR: "en-IN" };

function localeFor(currency) {
  return CURRENCY_LOCALE[currency] || "en-US";
}

export function formatMoney(value, currency) {
  if (!isFinite(value)) value = 0;
  var locale = localeFor(currency);
  try {
    return value.toLocaleString(locale, {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 0
    });
  } catch (e) {
    return (currency || "USD") + " " + Math.round(value).toLocaleString(locale);
  }
}

export function formatMoney2(value, currency) {
  if (!isFinite(value)) value = 0;
  var locale = localeFor(currency);
  try {
    return value.toLocaleString(locale, {
      style: "currency",
      currency: currency || "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  } catch (e) {
    return (currency || "USD") + " " + value.toFixed(2);
  }
}

export function formatPercent(value, digits) {
  if (!isFinite(value)) return "0%";
  return (value * 100).toFixed(digits === undefined ? 1 : digits) + "%";
}

function tx(localized) {
  return t(localized, LOCALE);
}

// ---------------------------------------------------------------------------

/**
 * @param {import("../engine/types.js").EngineResult} result
 * @param {"reverse"|"forward"} mode
 * @param {Object} els - id -> HTMLElement map
 */
export function renderHeadline(result, mode, els) {
  var isReverse = mode === "reverse";

  els.headlineLabel.textContent = isReverse ? "Recommended hourly rate" : "Your net take-home";
  els.headlineValue.textContent = isReverse
    ? formatMoney2(result.hourlyRate, result.billingCurrency) + " / hr"
    : formatMoney(result.netTakeHome, result.homeCurrency) + " / yr";

  var weeklyRate = result.hours.weeksWorked > 0
    ? (result.hourlyRate * result.hours.effectiveBillableHours) / result.hours.weeksWorked
    : 0;
  var dayRate = weeklyRate / 5;

  els.dayRate.textContent = formatMoney(dayRate, result.billingCurrency) + " / day";
  els.weekRate.textContent = formatMoney(weeklyRate, result.billingCurrency) + " / week";

  if (!result.converged) {
    els.convergenceWarning.hidden = false;
  } else {
    els.convergenceWarning.hidden = true;
  }
}

/**
 * @param {import("../engine/types.js").EngineResult} result
 * @param {HTMLElement} tbody
 */
export function renderBreakdownTable(result, tbody) {
  tbody.innerHTML = "";
  result.steps.forEach(function (step) {
    var tr = document.createElement("tr");
    if (step.isSubtotal) tr.className = "subtotal-row";

    var th = document.createElement("th");
    th.scope = "row";
    th.textContent = tx(step.label);
    if (step.isSimplification) {
      var badge = document.createElement("span");
      badge.className = "simplification-badge";
      badge.textContent = "estimate";
      th.appendChild(document.createTextNode(" "));
      th.appendChild(badge);
    }
    th.title = tx(step.explanation);

    var td = document.createElement("td");
    td.textContent = formatMoney(step.value, result.homeCurrency);

    tr.appendChild(th);
    tr.appendChild(td);
    tbody.appendChild(tr);
  });
}

/**
 * Derives waterfall bars purely from top-level CalcResult fields already
 * guaranteed by the standard shape — works for any country module.
 * @param {import("../engine/types.js").EngineResult} result
 */
export function deriveWaterfallBars(result) {
  var contributionsTotal = result.contributions.reduce(function (s, c) { return s + c.amount; }, 0);
  var otherTaxesTotal = result.otherTaxes.reduce(function (s, c) { return s + c.amount; }, 0);
  var netProfit = result.grossRevenue - result.businessExpenses;
  var otherCashOutflows =
    netProfit - contributionsTotal - result.incomeTax - result.regionalTax - otherTaxesTotal - result.netTakeHome;

  var bars = [{ key: "gross", label: "Gross revenue", delta: result.grossRevenue, isAbsolute: true, cls: "wf-gross" }];

  if (result.businessExpenses > 0.5) {
    bars.push({ key: "expenses", label: "Business expenses", delta: -result.businessExpenses, cls: "wf-expenses" });
  }
  if (contributionsTotal > 0.5) {
    bars.push({ key: "contrib", label: "Social contributions", delta: -contributionsTotal, cls: "wf-contrib" });
  }
  if (result.incomeTax > 0.5) {
    bars.push({ key: "incomeTax", label: "Income tax", delta: -result.incomeTax, cls: "wf-income" });
  }
  if (result.regionalTax > 0.5) {
    bars.push({ key: "regionalTax", label: "Regional tax", delta: -result.regionalTax, cls: "wf-regional" });
  }
  if (otherTaxesTotal > 0.5) {
    bars.push({ key: "otherTaxes", label: "Other taxes", delta: -otherTaxesTotal, cls: "wf-other-taxes" });
  }
  if (Math.abs(otherCashOutflows) > 0.5) {
    bars.push({ key: "other", label: "Health insurance & retirement", delta: -otherCashOutflows, cls: "wf-benefits" });
  }

  bars.push({ key: "net", label: "Net take-home", delta: result.netTakeHome, isAbsolute: true, cls: "wf-net" });

  return bars;
}

var SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Renders a hand-built SVG waterfall (no charting library) into `container`.
 * @param {import("../engine/types.js").EngineResult} result
 * @param {HTMLElement} container
 */
export function renderWaterfall(result, container) {
  container.innerHTML = "";
  var bars = deriveWaterfallBars(result);

  var width = 640;
  var height = 260;
  var padBottom = 34;
  var padTop = 10;
  var gap = 8;
  var barWidth = (width - gap * (bars.length - 1)) / bars.length;

  var maxValue = Math.max(result.grossRevenue, result.netTakeHome, 1);
  var scale = (height - padTop - padBottom) / maxValue;

  var svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 " + width + " " + height);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Waterfall chart from gross revenue to net take-home");
  svg.setAttribute("class", "waterfall-svg");

  var cumulative = 0;
  bars.forEach(function (bar, i) {
    var x = i * (barWidth + gap);
    var top, bottomValue;

    if (bar.isAbsolute) {
      bottomValue = 0;
      top = bar.delta;
      cumulative = bar.delta;
    } else {
      var start = cumulative;
      var end = cumulative + bar.delta;
      top = Math.max(start, end);
      bottomValue = Math.min(start, end);
      cumulative = end;
    }

    var barHeight = Math.max(1, (top - bottomValue) * scale);
    var y = padTop + (height - padTop - padBottom) - top * scale;

    var rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", x);
    rect.setAttribute("y", y);
    rect.setAttribute("width", barWidth);
    rect.setAttribute("height", barHeight);
    rect.setAttribute("class", "wf-bar " + bar.cls);
    var titleEl = document.createElementNS(SVG_NS, "title");
    titleEl.textContent = bar.label + ": " + formatMoney(Math.abs(bar.delta), result.homeCurrency);
    rect.appendChild(titleEl);
    svg.appendChild(rect);

    var label = document.createElementNS(SVG_NS, "text");
    label.setAttribute("x", x + barWidth / 2);
    label.setAttribute("y", height - padBottom + 14);
    label.setAttribute("class", "wf-label");
    label.setAttribute("text-anchor", "middle");
    label.textContent = bar.label.length > 14 ? bar.label.slice(0, 13) + "…" : bar.label;
    svg.appendChild(label);
  });

  container.appendChild(svg);
}

/**
 * @param {import("../engine/types.js").EngineResult} result
 * @param {Object} els
 */
export function renderRateContext(result, els) {
  els.effectiveRate.textContent = formatPercent(result.effectiveTaxRate);
  els.marginalRate.textContent = formatPercent(result.marginalTaxRate);

  if (result.nextBracket) {
    els.nextBracket.hidden = false;
    els.nextBracket.textContent =
      "You can earn " +
      formatMoney(result.nextBracket.amountToNext, result.homeCurrency) +
      " more in taxable income before crossing into the " +
      formatPercent(result.nextBracket.nextRate) +
      " bracket.";
  } else {
    els.nextBracket.hidden = false;
    els.nextBracket.textContent = "You're already in the top income tax bracket for your filing status.";
  }
}

/**
 * @param {import("../engine/types.js").EngineResult} result
 * @param {HTMLElement} container
 */
export function renderQuarterly(result, container) {
  container.innerHTML = "";
  if (!result.quarterlyEstimatedTax || !result.quarterlyEstimatedTax.length) {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  var list = document.createElement("ul");
  list.className = "quarterly-list";
  result.quarterlyEstimatedTax.forEach(function (q) {
    var li = document.createElement("li");
    li.textContent = tx(q.label) + " — " + q.dueDate + ": " + formatMoney(q.amount, result.homeCurrency);
    list.appendChild(li);
  });
  container.appendChild(list);
}

/**
 * @param {import("../engine/types.js").EngineResult} result
 * @param {HTMLElement} container
 */
export function renderWarnings(result, container) {
  container.innerHTML = "";
  if (!result.warnings.length) {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  var list = document.createElement("ul");
  list.className = "warnings-list";
  result.warnings.forEach(function (w) {
    var li = document.createElement("li");
    li.textContent = tx(w);
    list.appendChild(li);
  });
  container.appendChild(list);
}

/**
 * @param {import("../engine/types.js").EngineResult} result
 * @param {HTMLElement} el
 */
export function renderFreshnessBadge(result, el) {
  if (result.taxYear === null || result.lastVerified === null) {
    el.textContent = "User-supplied rates — not tied to a verified tax year.";
    el.classList.remove("freshness-stale");
    el.classList.add("freshness-ok");
    return;
  }

  var lastVerified = new Date(result.lastVerified + "T00:00:00Z");
  var now = new Date();
  var ageDays = (now.getTime() - lastVerified.getTime()) / 86400000;
  var stale = ageDays > 365;

  el.textContent = "Tax data for FY " + result.taxYear + ", last verified " + result.lastVerified + (stale ? " — may be out of date" : "");
  el.classList.toggle("freshness-stale", stale);
  el.classList.toggle("freshness-ok", !stale);
}

/**
 * @param {import("../engine/types.js").EngineResult} result
 * @param {"reverse"|"forward"} mode
 * @param {Object} inputs - raw form-derived CalcInput
 * @param {HTMLElement} el
 */
export function renderExplanation(result, mode, inputs, el) {
  var weeklyBillable = result.hours.weeksWorked > 0 ? result.hours.effectiveBillableHours / result.hours.weeksWorked : 0;

  var text =
    "To hit this number, you need to bill roughly " +
    weeklyBillable.toFixed(1) +
    " hours per week across " +
    Math.round(result.hours.weeksWorked) +
    " working weeks a year, after setting aside " +
    Math.round(inputs.hours.nonBillablePercent) +
    "% of your time for admin/sales and a " +
    Math.round(inputs.hours.bufferPercent) +
    "% buffer for slow months. Out of every " +
    result.billingCurrency +
    " you bill, about " +
    Math.round(result.effectiveTaxRate * 100) +
    "% goes to taxes and contributions, leaving you " +
    formatMoney(result.netTakeHome, result.homeCurrency) +
    " a year to actually live on.";

  el.textContent = text;
}

// ---------------------------------------------------------------------------
// Stage 6: scenario tools
// ---------------------------------------------------------------------------

/**
 * @param {{salary: number, converged: boolean, employerBenefitsValue: number}} estimate
 * @param {import("../engine/types.js").EngineResult} result
 * @param {HTMLElement} el
 */
export function renderSalaryComparison(estimate, result, el) {
  if (!estimate.converged) {
    el.innerHTML = "<p>Couldn't estimate an equivalent salary for this scenario.</p>";
    return;
  }

  var html =
    "<p>To match your " +
    formatMoney(result.netTakeHome, result.homeCurrency) +
    " take-home as a full-time employee, you'd need a salary of roughly <strong>" +
    formatMoney(estimate.salary, result.homeCurrency) +
    "</strong>.</p>";

  if (estimate.employerBenefitsValue > 0.5) {
    html +=
      "<p>On top of that, employers often also cover health insurance and retirement contributions worth around " +
      formatMoney(estimate.employerBenefitsValue, result.homeCurrency) +
      "/year — money you're currently paying yourself.</p>";
  }

  html +=
    '<span class="caveat">Approximate: assumes roughly half of any self-employment-style contributions would instead be paid by an employer on top of salary (real for the US/UK/Canada; less meaningful where this country has no such split, like Australia, Germany, or India). Not a substitute for country-specific payroll tax rules.</span>';

  el.innerHTML = html;
}

var SENSITIVITY_SVG_NS = "http://www.w3.org/2000/svg";

/**
 * @param {{rate: number, netTakeHome: number}[]} points
 * @param {number} currentRate
 * @param {string} currency
 * @param {HTMLElement} container
 */
export function renderSensitivityChart(points, currentRate, currency, container) {
  container.innerHTML = "";
  if (!points.length) return;

  var width = 640;
  var height = 220;
  var padLeft = 10;
  var padRight = 10;
  var padTop = 10;
  var padBottom = 28;
  var plotWidth = width - padLeft - padRight;
  var plotHeight = height - padTop - padBottom;

  var minRate = points[0].rate;
  var maxRate = points[points.length - 1].rate;
  var minNet = Math.min.apply(null, points.map(function (p) { return p.netTakeHome; }));
  var maxNet = Math.max.apply(null, points.map(function (p) { return p.netTakeHome; }));
  if (maxNet === minNet) maxNet = minNet + 1;

  function xFor(rate) {
    return padLeft + ((rate - minRate) / (maxRate - minRate)) * plotWidth;
  }
  function yFor(net) {
    return padTop + plotHeight - ((net - minNet) / (maxNet - minNet)) * plotHeight;
  }

  var svg = document.createElementNS(SENSITIVITY_SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 " + width + " " + height);
  svg.setAttribute("class", "sensitivity-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Net take-home across a range of hourly rates");

  var pathD = points
    .map(function (p, i) {
      return (i === 0 ? "M" : "L") + xFor(p.rate).toFixed(1) + "," + yFor(p.netTakeHome).toFixed(1);
    })
    .join(" ");
  var path = document.createElementNS(SENSITIVITY_SVG_NS, "path");
  path.setAttribute("d", pathD);
  path.setAttribute("class", "sensitivity-line");
  svg.appendChild(path);

  points.forEach(function (p) {
    var isCurrent = Math.abs(p.rate - currentRate) < (maxRate - minRate) / (points.length * 2);
    var circle = document.createElementNS(SENSITIVITY_SVG_NS, "circle");
    circle.setAttribute("cx", xFor(p.rate).toFixed(1));
    circle.setAttribute("cy", yFor(p.netTakeHome).toFixed(1));
    circle.setAttribute("r", isCurrent ? 5 : 3);
    circle.setAttribute("class", isCurrent ? "sensitivity-current" : "sensitivity-point");
    var titleEl = document.createElementNS(SENSITIVITY_SVG_NS, "title");
    titleEl.textContent = formatMoney2(p.rate, currency) + "/hr → " + formatMoney(p.netTakeHome, currency) + " take-home";
    circle.appendChild(titleEl);
    svg.appendChild(circle);

    var label = document.createElementNS(SENSITIVITY_SVG_NS, "text");
    label.setAttribute("x", xFor(p.rate).toFixed(1));
    label.setAttribute("y", height - padBottom + 14);
    label.setAttribute("class", "sensitivity-axis-label");
    label.setAttribute("text-anchor", "middle");
    label.textContent = formatMoney(p.rate, currency);
    svg.appendChild(label);
  });

  container.appendChild(svg);
}

/**
 * @param {Array<Object>} scenarios
 * @param {HTMLElement} tableContainer
 * @param {Function} onRemove - called with scenario id when a remove button is clicked
 * @param {Function} onLoad - called with scenario id when a load button is clicked
 */
export function renderScenarioComparison(scenarios, tableContainer, onRemove, onLoad) {
  tableContainer.innerHTML = "";
  if (!scenarios.length) {
    tableContainer.innerHTML = "<p>No saved scenarios yet.</p>";
    return;
  }

  var table = document.createElement("table");
  table.className = "scenario-table";

  var headRow = document.createElement("tr");
  headRow.appendChild(document.createElement("th"));
  scenarios.forEach(function (s) {
    var th = document.createElement("th");
    th.textContent = s.label;
    headRow.appendChild(th);
  });
  var thead = document.createElement("thead");
  thead.appendChild(headRow);
  table.appendChild(thead);

  var rows = [
    { key: "country", label: "Country" },
    { key: "mode", label: "Mode" },
    { key: "hourlyRate", label: "Hourly rate" },
    { key: "netTakeHome", label: "Net take-home" },
    { key: "effectiveTaxRate", label: "Effective tax rate" }
  ];

  var tbody = document.createElement("tbody");
  rows.forEach(function (rowDef) {
    var tr = document.createElement("tr");
    var th = document.createElement("th");
    th.scope = "row";
    th.textContent = rowDef.label;
    tr.appendChild(th);
    scenarios.forEach(function (s) {
      var td = document.createElement("td");
      td.textContent = s.display[rowDef.key];
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);

  var actionRow = document.createElement("tr");
  actionRow.appendChild(document.createElement("td"));
  scenarios.forEach(function (s) {
    var td = document.createElement("td");

    var loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "scenario-remove-btn";
    loadBtn.textContent = "Load";
    loadBtn.style.marginRight = "0.35rem";
    loadBtn.addEventListener("click", function () { onLoad(s.id); });
    td.appendChild(loadBtn);

    var removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "scenario-remove-btn";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", function () { onRemove(s.id); });
    td.appendChild(removeBtn);

    actionRow.appendChild(td);
  });
  tbody.appendChild(actionRow);

  tableContainer.appendChild(table);
}
