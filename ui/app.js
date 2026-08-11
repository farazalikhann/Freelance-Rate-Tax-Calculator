/**
 * ui/app.js
 * ---------------------------------------------------------------------------
 * The DOM orchestrator: reads form inputs, builds a CalcInput, calls the
 * engine (never does tax math itself), and hands the result to ui/render.js.
 * Adding a new country later is: import the module, add it to COUNTRIES,
 * add an <option> to the country <select> in index.html. Nothing else here
 * should need to change.
 * ---------------------------------------------------------------------------
 */

import { runForward, solveReverseHourlyRate } from "../engine/core.js";
import { updateURL, loadFromURL } from "./url-state.js";
import {
  renderHeadline,
  renderBreakdownTable,
  renderWaterfall,
  renderRateContext,
  renderQuarterly,
  renderWarnings,
  renderFreshnessBadge,
  renderExplanation,
  renderSalaryComparison,
  renderSensitivityChart,
  renderScenarioComparison,
  formatMoney,
  formatMoney2,
  formatPercent
} from "./render.js";
import { estimateEquivalentSalary, generateSensitivityCurve } from "./insights.js";
import { loadScenarios, saveScenario, removeScenario, canSave, maxScenarios } from "./scenarios.js";
import { exportResultAsCSV, exportResultAsPDF } from "./export.js";
import { t } from "../i18n/index.js";
import { getRatesTable, rateFromTable, SUPPORTED_CURRENCIES } from "../currency/fx.js";
import { us } from "../countries/us.js";
import { uk } from "../countries/uk.js";
import { india } from "../countries/in.js";
import { canada } from "../countries/ca.js";
import { australia } from "../countries/au.js";
import { germany } from "../countries/de.js";
import { generic } from "../countries/generic.js";

var COUNTRIES = { US: us, UK: uk, IN: india, CA: canada, AU: australia, DE: germany, XX: generic };
var DEFAULT_COUNTRY = "US";

// Per-country sensible defaults: target take-home, hourly rate, default
// region, and slider ceilings all need to scale with the country's home
// currency, or a ₹ user would land on a slider maxed out at an amount
// worth a few US dollars. Business structure and filing status default to
// each module's first listed option instead of being hardcoded here.
var COUNTRY_DEFAULTS = {
  US: { desiredTakeHome: 75000, hourlyRate: 85, takeHomeSliderMax: 300000, rateSliderMax: 300, region: "CA" },
  UK: { desiredTakeHome: 45000, hourlyRate: 55, takeHomeSliderMax: 200000, rateSliderMax: 200, region: "restOfUK" },
  IN: { desiredTakeHome: 1800000, hourlyRate: 2500, takeHomeSliderMax: 6000000, rateSliderMax: 6000, region: "" },
  CA: { desiredTakeHome: 90000, hourlyRate: 100, takeHomeSliderMax: 350000, rateSliderMax: 350, region: "ON" },
  AU: { desiredTakeHome: 100000, hourlyRate: 110, takeHomeSliderMax: 350000, rateSliderMax: 350, region: "" },
  DE: { desiredTakeHome: 60000, hourlyRate: 70, takeHomeSliderMax: 250000, rateSliderMax: 250, region: "" },
  XX: { desiredTakeHome: 75000, hourlyRate: 85, takeHomeSliderMax: 300000, rateSliderMax: 300, region: "" }
};

var DEFAULTS = {
  mode: "reverse",
  desiredTakeHome: COUNTRY_DEFAULTS[DEFAULT_COUNTRY].desiredTakeHome,
  hourlyRate: COUNTRY_DEFAULTS[DEFAULT_COUNTRY].hourlyRate,
  country: DEFAULT_COUNTRY,
  filingStatus: "single",
  region: COUNTRY_DEFAULTS[DEFAULT_COUNTRY].region,
  hoursMode: "weekly",
  weeklyHours: 30,
  totalHoursDirect: 1500,
  vacationWeeks: 3,
  publicHolidays: 10,
  sickDays: 5,
  nonBillablePercent: 25,
  bufferPercent: 10,
  qbiEnabled: true,
  expSoftware: 600,
  expHardware: 500,
  expInsurance: 400,
  expCoworking: 0,
  expMarketing: 300,
  expSubcontractors: 0,
  expEducation: 0,
  expTravel: 0,
  healthInsuranceMonthly: 450,
  retirementAnnual: 6000
};

var URL_FIELDS = [
  { param: "desiredTakeHome", id: "desired-take-home" },
  { param: "hourlyRate", id: "hourly-rate" },
  { param: "country", id: "country" },
  { param: "filingStatus", id: "filing-status" },
  { param: "region", id: "region" },
  { param: "businessStructure", id: "business-structure" },
  { param: "weeklyHours", id: "weekly-hours" },
  { param: "totalHoursDirect", id: "total-hours" },
  { param: "vacationWeeks", id: "vacation-weeks" },
  { param: "publicHolidays", id: "public-holidays" },
  { param: "sickDays", id: "sick-days" },
  { param: "nonBillablePercent", id: "non-billable-percent" },
  { param: "bufferPercent", id: "buffer-percent" },
  { param: "qbiEnabled", id: "qbi-toggle", prop: "checked" },
  { param: "hasPrivateHealthInsurance", id: "has-private-health-insurance", prop: "checked" },
  { param: "churchTaxEnabled", id: "church-tax-toggle", prop: "checked" },
  { param: "genericEffectiveTaxRate", id: "generic-effective-tax-rate" },
  { param: "genericSocialContributionRate", id: "generic-social-contribution-rate" },
  { param: "expSoftware", id: "expense-software" },
  { param: "expHardware", id: "expense-hardware" },
  { param: "expInsurance", id: "expense-insurance" },
  { param: "expCoworking", id: "expense-coworking" },
  { param: "expMarketing", id: "expense-marketing" },
  { param: "expSubcontractors", id: "expense-subcontractors" },
  { param: "expEducation", id: "expense-education" },
  { param: "expTravel", id: "expense-travel" },
  { param: "healthInsuranceMonthly", id: "health-insurance" },
  { param: "retirementAnnual", id: "retirement-annual" },
  { param: "billingCurrency", id: "billing-currency" },
  { param: "fxRateOverride", id: "fx-rate-override" },
  { param: "fxSpreadPercent", id: "fx-spread-percent" },
  { param: "paymentProcessingFeePercent", id: "payment-processing-fee-percent" }
];

var els = {};
var lastResult = null;
var lastInputs = null;
var lastMode = DEFAULTS.mode;

// Resolved FX rate state, refreshed asynchronously (network/cache) whenever
// the billing currency or country changes. recalculate() reads whatever is
// here synchronously — it never awaits a fetch, so the UI stays responsive
// and just self-corrects a moment after a fetch resolves.
var fxState = { billingCurrency: null, homeCurrency: null, rate: 1, source: "identity", fetchedAt: null };

document.addEventListener("DOMContentLoaded", init);

function init() {
  cacheEls();
  populateCountries();
  populateFilingStatuses(currentModule());
  populateRegions(currentModule());
  populateBusinessStructures(currentModule());
  updateCountrySpecificFieldVisibility(currentModule());
  populateBillingCurrency();
  resetBillingCurrencyToHome(currentModule());
  wireModeToggle();
  wireHoursModeToggle();
  wireAdvancedToggle();
  wireSliderPairs();
  wireCopyButton();
  wireDarkModeToggle();
  wirePresets();
  wireScenarioTools();
  wireExportButtons();
  var urlParams = loadFromURL(URL_FIELDS);
  // Re-populate for whatever country the URL specified, then re-apply the
  // URL's own values on top (population resets selects to a default).
  if (urlParams.has("country")) {
    populateFilingStatuses(currentModule());
    populateRegions(currentModule());
    populateBusinessStructures(currentModule());
    updateCountrySpecificFieldVisibility(currentModule());
    loadFromURL(URL_FIELDS);
  }
  if (!Array.from(urlParams.keys()).length) {
    applyCountryNumericDefaults(DEFAULT_COUNTRY);
  }
  wireInputListeners();
  recalculate();
  refreshFxRate(currentModule());
}

function $(id) {
  return document.getElementById(id);
}

function cacheEls() {
  [
    "calculator", "mode-reverse", "mode-forward", "reverse-fields", "forward-fields",
    "country", "filing-status", "region", "region-field-group", "region-label", "business-structure",
    "generic-fields", "au-fields", "de-fields", "us-fields",
    "hours-mode-weekly", "hours-mode-total", "weekly-hours-fields", "total-hours-fields",
    "advanced-toggle", "advanced-panel", "billing-currency", "fx-rate-display", "fx-rate-override",
    "fx-spread-percent", "payment-processing-fee-percent",
    "headline-label", "headline-value", "day-rate", "week-rate", "convergence-warning",
    "breakdown-tbody", "waterfall-container",
    "effective-rate", "marginal-rate", "next-bracket",
    "quarterly-container", "warnings-container", "freshness-badge",
    "plain-explanation", "copy-results", "copy-status", "dark-mode-toggle",
    "salary-comparison", "sensitivity-container",
    "preset-raise-rate", "preset-cut-nonbillable", "preset-add-vacation",
    "save-scenario", "scenario-status", "scenario-table-container",
    "export-csv", "export-pdf"
  ].forEach(function (id) {
    els[toCamel(id)] = $(id);
  });
}

function toCamel(id) {
  return id.replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); });
}

function currentModule() {
  var code = ($("country") && $("country").value) || DEFAULT_COUNTRY;
  return COUNTRIES[code] || COUNTRIES[DEFAULT_COUNTRY];
}

// ------------------------------ population ---------------------------------

function populateCountries() {
  var select = $("country");
  select.innerHTML = "";
  Object.keys(COUNTRIES).forEach(function (code) {
    var opt = document.createElement("option");
    opt.value = code;
    opt.textContent = countryDisplayName(code);
    select.appendChild(opt);
  });
  select.value = DEFAULT_COUNTRY;
}

function countryDisplayName(code) {
  var names = {
    US: "United States",
    UK: "United Kingdom",
    IN: "India",
    CA: "Canada",
    AU: "Australia",
    DE: "Germany",
    XX: "Generic / Other"
  };
  return names[code] || code;
}

function populateFilingStatuses(module) {
  var select = $("filing-status");
  select.innerHTML = "";
  module.filingStatuses.forEach(function (fs) {
    var opt = document.createElement("option");
    opt.value = fs.value;
    opt.textContent = t(fs.label, "en");
    select.appendChild(opt);
  });
  select.value = module.filingStatuses[0].value;
}

function populateRegions(module) {
  var select = $("region");
  var group = $("region-field-group");
  select.innerHTML = "";
  var codes = Object.keys(module.regions);
  if (!codes.length) {
    if (group) group.hidden = true;
    return;
  }
  if (group) group.hidden = false;
  if (els.regionLabel) els.regionLabel.textContent = t(module.regionLabel, "en") || "Region";

  codes.sort(function (a, b) {
    return t(module.regions[a].name, "en").localeCompare(t(module.regions[b].name, "en"));
  });
  codes.forEach(function (code) {
    var opt = document.createElement("option");
    opt.value = code;
    var region = module.regions[code];
    opt.textContent = t(region.name, "en") + (region.rate === 0 ? " (no income tax)" : "");
    select.appendChild(opt);
  });

  var countryDefaults = COUNTRY_DEFAULTS[module.metadata.code];
  var defaultRegion = countryDefaults && codes.indexOf(countryDefaults.region) !== -1 ? countryDefaults.region : codes[0];
  select.value = defaultRegion;
}

function populateBusinessStructures(module) {
  var select = $("business-structure");
  if (!select) return;
  select.innerHTML = "";
  module.businessStructures.forEach(function (bs) {
    var opt = document.createElement("option");
    opt.value = bs.value;
    opt.textContent = t(bs.label, "en");
    select.appendChild(opt);
  });
  select.value = module.businessStructures[0].value;
}

/**
 * Country-specific option fields (Generic's flat rates, Australia's MLS
 * cover toggle, Germany's church tax toggle, the US's QBI toggle) only
 * make sense for their own country — hide the rest so the form doesn't
 * show irrelevant fields for whatever's currently selected.
 */
function updateCountrySpecificFieldVisibility(module) {
  var code = module.metadata.code;
  if (els.genericFields) els.genericFields.hidden = code !== "XX";
  if (els.auFields) els.auFields.hidden = code !== "AU";
  if (els.deFields) els.deFields.hidden = code !== "DE";
  if (els.usFields) els.usFields.hidden = code !== "US";
}

function populateBillingCurrency() {
  var select = $("billing-currency");
  if (!select) return;
  select.innerHTML = "";
  SUPPORTED_CURRENCIES.forEach(function (c) {
    var opt = document.createElement("option");
    opt.value = c.code;
    opt.textContent = c.code + " — " + c.name;
    select.appendChild(opt);
  });
}

/**
 * Billing currency defaults to the selected country's home currency (no
 * conversion) — the sensible default for most freelancers, who bill in
 * the currency they also pay tax in. Independently overridable afterward.
 */
function resetBillingCurrencyToHome(module) {
  var select = $("billing-currency");
  if (select) select.value = module.metadata.currency;
  var override = $("fx-rate-override");
  if (override) override.value = "";
}

/**
 * Resolves the billing -> home currency rate (network/cache/fallback) and
 * stores it in fxState, then re-renders. Fire-and-forget from the caller's
 * perspective — recalculate() never awaits this, it just picks up
 * whatever's in fxState synchronously and self-corrects once this settles.
 */
async function refreshFxRate(module) {
  var billingSelect = $("billing-currency");
  var billingCurrency = (billingSelect && billingSelect.value) || module.metadata.currency;
  var homeCurrency = module.metadata.currency;

  if (billingCurrency === homeCurrency) {
    fxState = { billingCurrency: billingCurrency, homeCurrency: homeCurrency, rate: 1, source: "identity", fetchedAt: null };
    renderFxRateDisplay();
    recalculate();
    return;
  }

  renderFxRateDisplay(); // fxState doesn't match this pair yet, so this renders the "fetching" state

  var table = await getRatesTable(billingCurrency);
  var rate = rateFromTable(table.rates, homeCurrency);

  fxState = {
    billingCurrency: billingCurrency,
    homeCurrency: homeCurrency,
    rate: rate || 1,
    source: rate ? table.source : "fallback",
    fetchedAt: table.fetchedAt
  };

  renderFxRateDisplay();
  recalculate();
}

var FX_SOURCE_LABELS = {
  live: "live rate",
  cache: "cached rate",
  "stale-cache": "cached rate (offline)",
  fallback: "approximate fallback rate"
};

/**
 * Always derives billing/home currency from the live DOM (never from
 * fxState) — fxState only supplies the resolved numeric rate once a fetch
 * for the CURRENT pair has completed. Comparing fxState's own recorded
 * pair against the current DOM pair is how this detects "still fetching"
 * without a separate pending flag that could fall out of sync.
 */
function renderFxRateDisplay() {
  var el = els.fxRateDisplay;
  if (!el) return;

  var module = currentModule();
  var homeCurrency = module.metadata.currency;
  var billingSelect = $("billing-currency");
  var billingCurrency = (billingSelect && billingSelect.value) || homeCurrency;

  if (billingCurrency === homeCurrency) {
    el.textContent = "Same as home currency — no conversion needed.";
    el.dataset.source = "identity";
    return;
  }

  var overrideEl = $("fx-rate-override");
  var overrideVal = overrideEl ? parseFloat(overrideEl.value) : NaN;
  var hasOverride = overrideEl && overrideEl.value !== "" && !isNaN(overrideVal) && overrideVal > 0;

  if (hasOverride) {
    el.textContent = "1 " + billingCurrency + " = " + overrideVal.toFixed(4) + " " + homeCurrency + " (manual override)";
    el.dataset.source = "manual";
    return;
  }

  var resolvedForThisPair = fxState.billingCurrency === billingCurrency && fxState.homeCurrency === homeCurrency;
  if (!resolvedForThisPair) {
    el.textContent = "Fetching current rate for " + billingCurrency + " → " + homeCurrency + "…";
    el.dataset.source = "pending";
    return;
  }

  var dateLabel = fxState.fetchedAt ? new Date(fxState.fetchedAt).toLocaleString() : "unknown date";
  var sourceLabel = FX_SOURCE_LABELS[fxState.source] || fxState.source;
  el.textContent = "1 " + billingCurrency + " = " + fxState.rate.toFixed(4) + " " + homeCurrency + " (" + sourceLabel + ", as of " + dateLabel + ")";
  el.dataset.source = fxState.source;
}

/**
 * Resets the target take-home / hourly rate fields (and their slider
 * ceilings) to sensible defaults for the given country's home currency.
 */
function applyCountryNumericDefaults(countryCode) {
  var d = COUNTRY_DEFAULTS[countryCode];
  if (!d) return;

  var takeHomeSlider = $("desired-take-home-slider");
  var takeHomeInput = $("desired-take-home");
  if (takeHomeSlider) takeHomeSlider.max = d.takeHomeSliderMax;
  if (takeHomeInput) takeHomeInput.value = d.desiredTakeHome;
  if (takeHomeSlider) takeHomeSlider.value = Math.min(d.desiredTakeHome, d.takeHomeSliderMax);

  var rateSlider = $("hourly-rate-slider");
  var rateInput = $("hourly-rate");
  if (rateSlider) rateSlider.max = d.rateSliderMax;
  if (rateInput) rateInput.value = d.hourlyRate;
  if (rateSlider) rateSlider.value = Math.min(d.hourlyRate, d.rateSliderMax);
}

// ------------------------------ mode toggles --------------------------------

function wireModeToggle() {
  $("mode-reverse").addEventListener("click", function () { setMode("reverse"); });
  $("mode-forward").addEventListener("click", function () { setMode("forward"); });
}

function setMode(mode) {
  var isReverse = mode === "reverse";
  $("mode-reverse").setAttribute("aria-pressed", String(isReverse));
  $("mode-forward").setAttribute("aria-pressed", String(!isReverse));
  $("reverse-fields").hidden = !isReverse;
  $("forward-fields").hidden = isReverse;
  $("calculator").dataset.mode = mode;
  recalculate();
}

function wireHoursModeToggle() {
  $("hours-mode-weekly").addEventListener("click", function () { setHoursMode("weekly"); });
  $("hours-mode-total").addEventListener("click", function () { setHoursMode("total"); });
}

function setHoursMode(mode) {
  var isWeekly = mode === "weekly";
  $("hours-mode-weekly").setAttribute("aria-pressed", String(isWeekly));
  $("hours-mode-total").setAttribute("aria-pressed", String(!isWeekly));
  $("weekly-hours-fields").hidden = !isWeekly;
  $("total-hours-fields").hidden = isWeekly;
  recalculate();
}

function wireAdvancedToggle() {
  var toggle = $("advanced-toggle");
  var panel = $("advanced-panel");
  toggle.addEventListener("click", function () {
    var expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!expanded));
    panel.hidden = expanded;
  });
}

function wireSliderPairs() {
  document.querySelectorAll("[data-pair]").forEach(function (slider) {
    var partner = $(slider.dataset.pair);
    if (!partner) return;
    slider.addEventListener("input", function () {
      partner.value = slider.value;
      recalculate();
    });
  });
}

function wireInputListeners() {
  var form = $("calculator-form");
  form.addEventListener("input", function (e) {
    if (e.target.dataset.pair) return; // handled by wireSliderPairs
    var sliderPartner = $(e.target.id + "-slider");
    if (sliderPartner) sliderPartner.value = e.target.value;
    recalculate();
  });
  form.addEventListener("change", function (e) {
    if (e.target.id === "country") {
      var module = currentModule();
      populateFilingStatuses(module);
      populateRegions(module);
      populateBusinessStructures(module);
      updateCountrySpecificFieldVisibility(module);
      applyCountryNumericDefaults(module.metadata.code);
      resetBillingCurrencyToHome(module);
      refreshFxRate(module); // async; re-renders and recalculates itself when resolved
      return;
    }
    if (e.target.id === "billing-currency") {
      var overrideEl = $("fx-rate-override");
      if (overrideEl) overrideEl.value = "";
      refreshFxRate(currentModule());
      return;
    }
    recalculate();
  });
}

function wireDarkModeToggle() {
  var toggle = $("dark-mode-toggle");
  if (!toggle) return;
  var stored = null;
  try { stored = window.localStorage.getItem("theme"); } catch (e) {}
  if (stored) document.documentElement.setAttribute("data-theme", stored);

  toggle.addEventListener("click", function () {
    var current = document.documentElement.getAttribute("data-theme");
    var next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { window.localStorage.setItem("theme", next); } catch (e) {}
  });
}

// ------------------------------ read inputs ----------------------------------

function readInputs() {
  var mode = $("calculator").dataset.mode || DEFAULTS.mode;
  var hoursMode = $("total-hours-fields").hidden ? "weekly" : "total";

  return {
    mode: mode,
    targetTakeHome: numberValue("desired-take-home", DEFAULTS.desiredTakeHome),
    hourlyRate: numberValue("hourly-rate", DEFAULTS.hourlyRate),
    region: $("region").value || "",
    filingStatus: $("filing-status").value || DEFAULTS.filingStatus,
    businessStructure: ($("business-structure") && $("business-structure").value) || "soleProprietor",
    dependants: 0,
    hours: {
      mode: hoursMode,
      weeklyHours: numberValue("weekly-hours", DEFAULTS.weeklyHours),
      totalHoursDirect: numberValue("total-hours", DEFAULTS.totalHoursDirect),
      vacationWeeks: numberValue("vacation-weeks", DEFAULTS.vacationWeeks),
      publicHolidays: numberValue("public-holidays", DEFAULTS.publicHolidays),
      sickDays: numberValue("sick-days", DEFAULTS.sickDays),
      nonBillablePercent: numberValue("non-billable-percent", DEFAULTS.nonBillablePercent),
      bufferPercent: numberValue("buffer-percent", DEFAULTS.bufferPercent)
    },
    expenses: {
      software: numberValue("expense-software", DEFAULTS.expSoftware),
      hardware: numberValue("expense-hardware", DEFAULTS.expHardware),
      insurance: numberValue("expense-insurance", DEFAULTS.expInsurance),
      coworking: numberValue("expense-coworking", DEFAULTS.expCoworking),
      marketing: numberValue("expense-marketing", DEFAULTS.expMarketing),
      subcontractors: numberValue("expense-subcontractors", DEFAULTS.expSubcontractors),
      education: numberValue("expense-education", DEFAULTS.expEducation),
      travel: numberValue("expense-travel", DEFAULTS.expTravel)
    },
    healthInsuranceAnnual: numberValue("health-insurance", DEFAULTS.healthInsuranceMonthly) * 12,
    retirementAnnual: numberValue("retirement-annual", DEFAULTS.retirementAnnual),
    options: {
      qbiEnabled: $("qbi-toggle") ? $("qbi-toggle").checked : true,
      hasPrivateHealthInsurance: $("has-private-health-insurance") ? $("has-private-health-insurance").checked : true,
      churchTaxEnabled: $("church-tax-toggle") ? $("church-tax-toggle").checked : false,
      effectiveTaxRatePercent: numberValue("generic-effective-tax-rate", 25),
      socialContributionRatePercent: numberValue("generic-social-contribution-rate", 10)
    }
  };
}

function numberValue(id, fallback) {
  var el = $(id);
  if (!el) return fallback;
  var v = parseFloat(el.value);
  return isNaN(v) ? fallback : v;
}

function buildFxContext(module) {
  var homeCurrency = module.metadata.currency;
  var billingSelect = $("billing-currency");
  var billingCurrency = (billingSelect && billingSelect.value) || homeCurrency;

  var overrideEl = $("fx-rate-override");
  var overrideVal = overrideEl ? parseFloat(overrideEl.value) : NaN;
  var hasOverride = overrideEl && overrideEl.value !== "" && !isNaN(overrideVal) && overrideVal > 0;

  var rate;
  if (billingCurrency === homeCurrency) {
    rate = 1;
  } else if (hasOverride) {
    rate = overrideVal;
  } else if (fxState.billingCurrency === billingCurrency && fxState.homeCurrency === homeCurrency) {
    // Only trust fxState's resolved rate when it was fetched for THIS exact
    // pair — otherwise a fetch for a just-changed pair may still be
    // in-flight, and using the previous pair's rate would silently mix
    // currencies. Falls back to identity (1) until refreshFxRate resolves.
    rate = fxState.rate;
  } else {
    rate = 1;
  }

  return {
    homeCurrency: homeCurrency,
    billingCurrency: billingCurrency,
    fxRate: rate,
    fxSpreadPercent: numberValue("fx-spread-percent", 2),
    paymentProcessingFeePercent: numberValue("payment-processing-fee-percent", 0)
  };
}

// ------------------------------ recalculate & render ---------------------------

function recalculate() {
  var module = currentModule();
  var inputs = readInputs();
  var fxContext = buildFxContext(module);
  renderFxRateDisplay();

  var result;
  if (inputs.mode === "reverse") {
    result = solveReverseHourlyRate(module, inputs, fxContext);
  } else {
    result = runForward(module, inputs, fxContext);
  }

  lastResult = result;
  lastInputs = inputs;
  lastMode = inputs.mode;

  renderHeadline(result, inputs.mode, els);
  renderBreakdownTable(result, els.breakdownTbody);
  renderWaterfall(result, els.waterfallContainer);
  renderRateContext(result, els);
  renderQuarterly(result, els.quarterlyContainer);
  renderWarnings(result, els.warningsContainer);
  renderFreshnessBadge(result, els.freshnessBadge);
  renderExplanation(result, inputs.mode, inputs, els.plainExplanation);

  var salaryEstimate = estimateEquivalentSalary(module, inputs, result.netTakeHome);
  renderSalaryComparison(salaryEstimate, result, els.salaryComparison);

  var sensitivityPoints = generateSensitivityCurve(module, inputs, fxContext, result.hourlyRate);
  renderSensitivityChart(sensitivityPoints, result.hourlyRate, result.billingCurrency, els.sensitivityContainer);

  updateURL(URL_FIELDS, { mode: inputs.mode });
}

// ------------------------------ presets -----------------------------------------

function wirePresets() {
  $("preset-raise-rate").addEventListener("click", function () {
    if (!lastResult) return;
    var newRate = lastResult.hourlyRate * 1.1;
    setMode("forward");
    $("hourly-rate").value = newRate.toFixed(2);
    var slider = $("hourly-rate-slider");
    if (slider) {
      if (Number(slider.max) < newRate) slider.max = Math.ceil(newRate * 1.2);
      slider.value = newRate;
    }
    recalculate();
  });

  $("preset-cut-nonbillable").addEventListener("click", function () {
    $("non-billable-percent").value = 15;
    var slider = $("non-billable-percent-slider");
    if (slider) slider.value = 15;
    recalculate();
  });

  $("preset-add-vacation").addEventListener("click", function () {
    var el = $("vacation-weeks");
    el.value = numberValue("vacation-weeks", 0) + 2;
    recalculate();
  });
}

// ------------------------------ scenario save/compare -----------------------------

function buildScenarioSnapshot(module, inputs, result) {
  var fields = {};
  URL_FIELDS.forEach(function (f) {
    var el = $(f.id);
    if (!el) return;
    fields[f.id] = f.prop === "checked" ? el.checked : el.value;
  });
  fields["calculator-mode"] = inputs.mode;
  fields["hours-mode"] = inputs.hours.mode;

  return {
    id: String(Date.now()) + Math.random().toString(36).slice(2, 6),
    label: countryDisplayName(module.metadata.code) + " — " + new Date().toLocaleTimeString(),
    fieldValues: fields,
    display: {
      country: countryDisplayName(module.metadata.code),
      mode: inputs.mode === "reverse" ? "Target take-home" : "Given rate",
      hourlyRate: formatMoney2(result.hourlyRate, result.billingCurrency),
      netTakeHome: formatMoney(result.netTakeHome, result.homeCurrency),
      effectiveTaxRate: formatPercent(result.effectiveTaxRate)
    }
  };
}

function renderScenarioTableFromStorage() {
  var scenarios = loadScenarios();
  renderScenarioComparison(scenarios, els.scenarioTableContainer, handleRemoveScenario, handleLoadScenario);
  if (els.saveScenario) els.saveScenario.disabled = !canSave();
}

function handleRemoveScenario(id) {
  removeScenario(id);
  renderScenarioTableFromStorage();
}

function handleLoadScenario(id) {
  var scenario = loadScenarios().filter(function (s) { return s.id === id; })[0];
  if (!scenario) return;

  var countryField = scenario.fieldValues.country;
  if (countryField) {
    $("country").value = countryField;
    var module = currentModule();
    populateFilingStatuses(module);
    populateRegions(module);
    populateBusinessStructures(module);
    updateCountrySpecificFieldVisibility(module);
  }

  Object.keys(scenario.fieldValues).forEach(function (id2) {
    var el = $(id2);
    if (!el) return;
    if (el.type === "checkbox") el.checked = scenario.fieldValues[id2];
    else el.value = scenario.fieldValues[id2];
  });

  if (scenario.fieldValues["calculator-mode"]) setMode(scenario.fieldValues["calculator-mode"]);
  if (scenario.fieldValues["hours-mode"]) setHoursMode(scenario.fieldValues["hours-mode"]);

  document.querySelectorAll("[data-pair]").forEach(function (slider) {
    var partner = $(slider.dataset.pair);
    if (partner) slider.value = partner.value;
  });

  refreshFxRate(currentModule());
  if (els.scenarioStatus) els.scenarioStatus.textContent = "Scenario loaded.";
}

function wireScenarioTools() {
  renderScenarioTableFromStorage();

  els.saveScenario.addEventListener("click", function () {
    if (!lastResult || !lastInputs) return;
    if (!canSave()) {
      if (els.scenarioStatus) els.scenarioStatus.textContent = "Remove a scenario before saving another (max " + maxScenarios() + ").";
      return;
    }
    var scenario = buildScenarioSnapshot(currentModule(), lastInputs, lastResult);
    saveScenario(scenario);
    renderScenarioTableFromStorage();
    if (els.scenarioStatus) els.scenarioStatus.textContent = "Scenario saved.";
  });
}

// ------------------------------ exports -------------------------------------------

function wireExportButtons() {
  els.exportCsv.addEventListener("click", function () {
    if (!lastResult) return;
    exportResultAsCSV(lastResult);
  });
  els.exportPdf.addEventListener("click", function () {
    exportResultAsPDF();
  });
}

// ------------------------------ copy results ------------------------------------

function wireCopyButton() {
  $("copy-results").addEventListener("click", function () {
    if (!lastResult) return;
    var r = lastResult;
    var isReverse = lastMode === "reverse";
    var lines = [
      "Freelance Rate & Tax Calculator (" + r.taxYear + " tax figures, " + r.homeCurrency + ")",
      isReverse ? "Recommended hourly rate: " + r.hourlyRate.toFixed(2) + " " + r.billingCurrency : "Net take-home: " + Math.round(r.netTakeHome) + " " + r.homeCurrency,
      "Gross revenue: " + Math.round(r.grossRevenue) + " " + r.homeCurrency,
      "Business expenses: " + Math.round(r.businessExpenses) + " " + r.homeCurrency,
      "Total tax & contributions: " + Math.round(r.totalTax) + " " + r.homeCurrency,
      "Net take-home: " + Math.round(r.netTakeHome) + " " + r.homeCurrency,
      "Effective tax rate: " + (r.effectiveTaxRate * 100).toFixed(1) + "%",
      "Marginal tax rate: " + (r.marginalTaxRate * 100).toFixed(1) + "%",
      r.billingCurrency !== r.homeCurrency ? "Billed in: " + r.billingCurrency + " (" + els.fxRateDisplay.textContent + ")" : null,
      window.location.href
    ].filter(function (line) { return line !== null; });
    var text = lines.join("\n");

    var announce = function (msg) { if (els.copyStatus) els.copyStatus.textContent = msg; };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        announce("Copied to clipboard!");
      }).catch(function () {
        announce("Could not copy — please copy manually.");
      });
    } else {
      announce("Clipboard not available — please copy manually.");
    }
  });
}
