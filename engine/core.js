/**
 * engine/core.js
 * ---------------------------------------------------------------------------
 * Country-agnostic orchestration: hours -> gross receipts, billing currency
 * -> home currency, the reverse-mode bisection solver, the shared
 * "standard pipeline" helper that structurally-similar country modules can
 * reuse, and a runtime shape validator used by the test suite.
 *
 * Nothing in this file contains a tax rate, bracket, or threshold. See
 * engine/types.js for the full contract this file implements.
 * ---------------------------------------------------------------------------
 */

import { convert, percentCost } from "../currency/fx.js";

// Seed value only, for picking a starting upper bound before the bisection
// solver's doubling loop takes over and self-corrects (see
// solveReverseHourlyRate). Not used anywhere in the actual tax math.
var SEED_ANNUAL_HOURS = 1000;

var DEFAULT_TOLERANCE = 1;
var DEFAULT_MAX_DOUBLINGS = 40;
var DEFAULT_MAX_BISECTION_ITERS = 100;

// ---------------------------------------------------------------------------
// Small constructors, used by every country module.
// ---------------------------------------------------------------------------

/**
 * Builds a LocalizedText.
 * @param {string} key
 * @param {string} fallback - default English text, already interpolated
 * @param {Object} [params]
 * @returns {import("./types.js").LocalizedText}
 */
export function lz(key, fallback, params) {
  return { key: key, fallback: fallback, params: params || undefined };
}

/**
 * Builds a StepLine.
 * @param {import("./types.js").LocalizedText} label
 * @param {number} value
 * @param {import("./types.js").LocalizedText} explanation
 * @param {{isSimplification?: boolean, isSubtotal?: boolean}} [opts]
 * @returns {import("./types.js").StepLine}
 */
export function makeStep(label, value, explanation, opts) {
  opts = opts || {};
  return {
    label: label,
    value: value,
    explanation: explanation,
    isSimplification: !!opts.isSimplification,
    isSubtotal: !!opts.isSubtotal
  };
}

/**
 * Builds a ContributionLine.
 * @param {import("./types.js").LocalizedText} label
 * @param {number} amount
 * @param {import("./types.js").LocalizedText} explanation
 * @returns {import("./types.js").ContributionLine}
 */
export function makeContribution(label, amount, explanation) {
  return { label: label, amount: amount, explanation: explanation };
}

// ---------------------------------------------------------------------------
// Generic math helpers reusable by any progressive-bracket country.
// ---------------------------------------------------------------------------

/**
 * Progressive bracket tax calculation. `brackets` is an array of
 * {rate, upTo} ordered ascending, with the last entry's upTo = Infinity.
 * @param {number} taxableIncome
 * @param {{rate:number, upTo:number}[]} brackets
 * @returns {number}
 */
export function computeProgressiveTax(taxableIncome, brackets) {
  if (taxableIncome <= 0) return 0;
  var tax = 0;
  var prev = 0;
  for (var i = 0; i < brackets.length; i++) {
    var b = brackets[i];
    var upto = Math.min(taxableIncome, b.upTo);
    if (upto > prev) tax += (upto - prev) * b.rate;
    if (taxableIncome <= b.upTo) break;
    prev = b.upTo;
  }
  return tax;
}

/**
 * Returns the bracket that taxableIncome's last dollar falls into.
 * @param {number} taxableIncome
 * @param {{rate:number, upTo:number}[]} brackets
 * @returns {{rate:number, upTo:number}}
 */
export function findMarginalBracket(taxableIncome, brackets) {
  for (var i = 0; i < brackets.length; i++) {
    if (taxableIncome <= brackets[i].upTo) return brackets[i];
  }
  return brackets[brackets.length - 1];
}

/**
 * Returns how much more taxable income is needed to cross into the next
 * bracket, and that bracket's rate — or null if already in the top bracket.
 * @param {number} taxableIncome
 * @param {{rate:number, upTo:number}[]} brackets
 * @returns {{amountToNext:number, nextRate:number}|null}
 */
export function findNextBracket(taxableIncome, brackets) {
  var idx = -1;
  for (var i = 0; i < brackets.length; i++) {
    if (taxableIncome <= brackets[i].upTo) {
      idx = i;
      break;
    }
  }
  if (idx === -1 || idx >= brackets.length - 1) return null;
  return {
    amountToNext: brackets[idx].upTo - taxableIncome,
    nextRate: brackets[idx + 1].rate
  };
}

// ---------------------------------------------------------------------------
// Hours -> effective billable hours (cross-cutting, identical for every
// country, so it lives here rather than being duplicated per module).
// ---------------------------------------------------------------------------

/**
 * @param {import("./types.js").HoursInput} hoursInput
 * @returns {import("./types.js").HoursDetail}
 */
export function computeEffectiveHours(hoursInput) {
  var vacationWeeks = hoursInput.vacationWeeks || 0;
  var publicHolidayWeeks = (hoursInput.publicHolidays || 0) / 5;
  var sickWeeks = (hoursInput.sickDays || 0) / 5;
  var weeksWorked = clamp(52 - vacationWeeks - publicHolidayWeeks - sickWeeks, 1, 52);

  var totalWorkingHours;
  if (hoursInput.mode === "total") {
    totalWorkingHours = Math.max(0, hoursInput.totalHoursDirect || 0);
  } else {
    totalWorkingHours = Math.max(0, hoursInput.weeklyHours || 0) * weeksWorked;
  }

  var nonBillablePercent = clamp(hoursInput.nonBillablePercent || 0, 0, 95);
  var bufferPercent = clamp(hoursInput.bufferPercent || 0, 0, 95);
  var reductionFactor = Math.max(0.05, (1 - nonBillablePercent / 100) * (1 - bufferPercent / 100));

  return {
    weeksWorked: weeksWorked,
    totalWorkingHours: totalWorkingHours,
    effectiveBillableHours: totalWorkingHours * reductionFactor
  };
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// ---------------------------------------------------------------------------
// Deductible cost assembly (business expenses + FX spread + processing fee,
// all as named, categorized entries — see the boundary note in types.js).
// ---------------------------------------------------------------------------

var EXPENSE_KEYS = [
  "software",
  "hardware",
  "insurance",
  "coworking",
  "marketing",
  "subcontractors",
  "education",
  "travel"
];

/**
 * @param {import("./types.js").ExpensesInput} expenses
 * @param {number} fxSpreadCost - home currency
 * @param {number} paymentProcessingCost - home currency
 * @returns {import("./types.js").DeductibleCost[]}
 */
export function buildDeductibleCosts(expenses, fxSpreadCost, paymentProcessingCost) {
  var costs = EXPENSE_KEYS.map(function (key) {
    return { key: key, category: "expense", amount: Math.max(0, (expenses && expenses[key]) || 0) };
  });
  costs.push({ key: "fxSpread", category: "fxSpread", amount: Math.max(0, fxSpreadCost || 0) });
  costs.push({
    key: "paymentProcessing",
    category: "paymentProcessing",
    amount: Math.max(0, paymentProcessingCost || 0)
  });
  return costs;
}

export function sumCosts(deductibleCosts) {
  return deductibleCosts.reduce(function (sum, c) {
    return sum + c.amount;
  }, 0);
}

/**
 * Splits deductibleCosts by category so FX spread and payment processing
 * fees can be shown as their own visible line items, rather than buried
 * inside an aggregate "business expenses" figure — freelancers should see
 * exactly what Wise/PayPal/Payoneer-style cuts cost them each month.
 * @param {import("./types.js").DeductibleCost[]} deductibleCosts
 * @returns {{expenses: number, fxSpread: number, paymentProcessing: number}}
 */
export function splitDeductibleCosts(deductibleCosts) {
  var result = { expenses: 0, fxSpread: 0, paymentProcessing: 0 };
  deductibleCosts.forEach(function (c) {
    if (c.category === "fxSpread") result.fxSpread += c.amount;
    else if (c.category === "paymentProcessing") result.paymentProcessing += c.amount;
    else result.expenses += c.amount;
  });
  return result;
}

export function sumAmounts(lines) {
  return lines.reduce(function (sum, l) {
    return sum + l.amount;
  }, 0);
}

// ---------------------------------------------------------------------------
// The shared pipeline helper. Structurally-similar country modules (revenue
// -> costs -> profit -> social contributions -> deductions -> progressive
// income tax -> regional tax -> net take-home) can implement calculate() as
// `return runStandardPipeline(this, input);`. Countries whose structure
// doesn't fit (e.g. a presumptive-taxation scheme) implement calculate()
// directly instead — the engine only ever calls calculate(), so both are
// indistinguishable from outside the module. This helper's exact hook
// contract is expected to flex slightly once more countries are added; the
// interface `calculate()` itself never does.
// ---------------------------------------------------------------------------

/**
 * @param {import("./types.js").CountryModule} module
 * @param {import("./types.js").CalcInput & import("./types.js").CountryCalcExtras} input
 * @returns {import("./types.js").CalcResult}
 */
export function runStandardPipeline(module, input) {
  var steps = [];

  var businessExpenses = sumCosts(input.deductibleCosts);
  var costSplit = splitDeductibleCosts(input.deductibleCosts);
  steps.push(
    makeStep(
      lz("engine.steps.grossRevenue", "Gross revenue"),
      input.grossRevenue,
      lz("engine.steps.grossRevenueExplain", "Total billed to clients, converted to your home currency.")
    )
  );
  steps.push(
    makeStep(
      lz("engine.steps.businessExpenses", "Business expenses"),
      -costSplit.expenses,
      lz("engine.steps.businessExpensesExplain", "Software, hardware, insurance, coworking, marketing, subcontractors, education, and travel.")
    )
  );
  if (costSplit.fxSpread > 0.5) {
    steps.push(
      makeStep(
        lz("engine.steps.fxSpread", "FX conversion spread"),
        -costSplit.fxSpread,
        lz("engine.steps.fxSpreadExplain", "The cut your payment provider takes converting billing currency into your home currency.")
      )
    );
  }
  if (costSplit.paymentProcessing > 0.5) {
    steps.push(
      makeStep(
        lz("engine.steps.paymentProcessing", "Payment processing fees"),
        -costSplit.paymentProcessing,
        lz("engine.steps.paymentProcessingExplain", "Fees charged by your payment processor to receive client payments.")
      )
    );
  }

  var netProfit = Math.max(0, input.grossRevenue - businessExpenses);
  steps.push(
    makeStep(
      lz("engine.steps.netProfit", "Net business profit"),
      netProfit,
      lz("engine.steps.netProfitExplain", "Gross revenue minus business expenses."),
      { isSubtotal: true }
    )
  );

  var context = Object.assign({}, input, { netProfit: netProfit });

  var contributions = module.socialContributions(netProfit, context);
  contributions.forEach(function (c) {
    steps.push(makeStep(c.label, -c.amount, c.explanation));
  });
  var contributionsTotal = sumAmounts(contributions);

  context = Object.assign({}, context, { contributions: contributions, contributionsTotal: contributionsTotal });

  var deductionsResult = module.deductions(context);
  deductionsResult.extraSteps.forEach(function (s) {
    steps.push(s);
  });

  var incomeTax = module.incomeTax(deductionsResult.taxableIncome, context);
  steps.push(
    makeStep(
      lz("engine.steps.incomeTax", "Income tax"),
      -incomeTax,
      lz("engine.steps.incomeTaxExplain", "National/federal income tax on taxable income.")
    )
  );

  var regionalTax = module.regionalTax ? module.regionalTax(deductionsResult, context) : 0;
  if (module.regionalTax) {
    steps.push(
      makeStep(
        lz("engine.steps.regionalTax", "Regional/state tax"),
        -regionalTax,
        lz("engine.steps.regionalTaxExplain", "Sub-national income tax for the selected region.")
      )
    );
  }

  var otherTaxes = module.otherTaxes ? module.otherTaxes(context, incomeTax) : [];
  otherTaxes.forEach(function (o) {
    steps.push(makeStep(o.label, -o.amount, o.explanation));
  });

  var totalTax = contributionsTotal + incomeTax + regionalTax + sumAmounts(otherTaxes);
  var netTakeHome = netProfit - contributionsTotal - incomeTax - regionalTax - sumAmounts(otherTaxes) - deductionsResult.cashOutflows;

  steps.push(
    makeStep(
      lz("engine.steps.netTakeHome", "Net take-home"),
      netTakeHome,
      lz(
        "engine.steps.netTakeHomeExplain",
        "What's left after business expenses, taxes, health insurance, and retirement contributions."
      ),
      { isSubtotal: true }
    )
  );

  var effectiveTaxRate = input.grossRevenue > 0 ? totalTax / input.grossRevenue : 0;
  var marginalTaxRate = module.marginalTaxRate
    ? module.marginalTaxRate(deductionsResult.taxableIncome, context)
    : 0;
  var nextBracket = module.nextBracket ? module.nextBracket(deductionsResult.taxableIncome, context) : null;
  var quarterlyEstimatedTax = module.quarterlyEstimatedTax
    ? module.quarterlyEstimatedTax(context, totalTax)
    : null;

  var warnings = (module.notes || []).slice();

  return {
    grossRevenue: input.grossRevenue,
    businessExpenses: businessExpenses,
    netProfit: netProfit,
    contributions: contributions,
    incomeTax: incomeTax,
    regionalTax: regionalTax,
    otherTaxes: otherTaxes,
    totalTax: totalTax,
    netTakeHome: netTakeHome,
    effectiveTaxRate: effectiveTaxRate,
    marginalTaxRate: marginalTaxRate,
    nextBracket: nextBracket,
    quarterlyEstimatedTax: quarterlyEstimatedTax,
    warnings: warnings,
    steps: steps
  };
}

// ---------------------------------------------------------------------------
// Engine <-> currency boundary, and the two entry points the UI calls.
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} FxContext
 * @property {string} homeCurrency
 * @property {string} billingCurrency
 * @property {number} fxRate - units of home currency per 1 unit of billing currency
 * @property {number} [fxSpreadPercent] - whole-number percent, ignored when homeCurrency === billingCurrency
 * @property {number} [paymentProcessingFeePercent] - whole-number percent
 */

/**
 * Runs the full forward pipeline for a given hourly rate (billing currency).
 * @param {import("./types.js").CountryModule} module
 * @param {import("./types.js").CalcInput} input
 * @param {FxContext} fxContext
 * @returns {import("./types.js").EngineResult}
 */
export function runForward(module, input, fxContext) {
  var hours = computeEffectiveHours(input.hours);
  var grossReceiptsBilling = Math.max(0, input.hourlyRate) * hours.effectiveBillableHours;

  var sameCurrency = fxContext.homeCurrency === fxContext.billingCurrency;
  var rate = sameCurrency ? 1 : fxContext.fxRate;
  var grossReceiptsHome = convert(grossReceiptsBilling, rate);

  var fxSpreadPercent = sameCurrency ? 0 : fxContext.fxSpreadPercent || 0;
  var fxSpreadCost = percentCost(grossReceiptsHome, fxSpreadPercent);

  var processingFeePercent = fxContext.paymentProcessingFeePercent || 0;
  var paymentProcessingCost = percentCost(grossReceiptsHome, processingFeePercent);

  var deductibleCosts = buildDeductibleCosts(input.expenses, fxSpreadCost, paymentProcessingCost);

  var countryInput = Object.assign({}, input, {
    grossRevenue: grossReceiptsHome,
    deductibleCosts: deductibleCosts,
    hoursDetail: hours
  });

  var raw = module.calculate(countryInput);

  return finalizeResult(raw, module, fxContext, input.hourlyRate, hours, true);
}

function finalizeResult(raw, module, fxContext, hourlyRate, hours, converged) {
  return Object.assign({}, raw, {
    converged: converged,
    homeCurrency: fxContext.homeCurrency,
    billingCurrency: fxContext.billingCurrency,
    taxYear: module.metadata.taxYear,
    lastVerified: module.metadata.lastVerified,
    hourlyRate: hourlyRate,
    hours: hours
  });
}

/**
 * Solves for the hourly rate (billing currency) that produces
 * `input.targetTakeHome` (home currency) as net take-home. Since the tax
 * pipeline is progressive/non-linear, this can't be solved algebraically.
 *
 * Bracket strategy: start at lo=0, seed hi from the target, then double hi
 * until the computed take-home meets or exceeds the target (capped at
 * maxDoublings), THEN bisect. A fixed upper bound would silently fail for
 * high-value currencies or high targets; this adapts to both.
 *
 * @param {import("./types.js").CountryModule} module
 * @param {import("./types.js").CalcInput} input
 * @param {FxContext} fxContext
 * @param {{tolerance?: number, maxDoublings?: number, maxBisectionIters?: number}} [opts]
 * @returns {import("./types.js").EngineResult}
 */
export function solveReverseHourlyRate(module, input, fxContext, opts) {
  opts = opts || {};
  var tolerance = opts.tolerance || DEFAULT_TOLERANCE;
  var maxDoublings = opts.maxDoublings || DEFAULT_MAX_DOUBLINGS;
  var maxBisectionIters = opts.maxBisectionIters || DEFAULT_MAX_BISECTION_ITERS;
  var target = input.targetTakeHome;

  function evaluate(hourlyRate) {
    return runForward(module, Object.assign({}, input, { hourlyRate: hourlyRate }), fxContext);
  }

  var zeroResult = evaluate(0);
  if (zeroResult.netTakeHome >= target) {
    return Object.assign({}, zeroResult, { converged: true });
  }

  var lo = 0;
  var hi = Math.max(1, target / SEED_ANNUAL_HOURS);
  var hiResult = evaluate(hi);
  var doublings = 0;
  while (hiResult.netTakeHome < target && doublings < maxDoublings) {
    hi *= 2;
    hiResult = evaluate(hi);
    doublings++;
  }

  if (hiResult.netTakeHome < target) {
    return Object.assign({}, hiResult, {
      converged: false,
      warnings: hiResult.warnings.concat([
        lz(
          "engine.warnings.unreachableTarget",
          "This target take-home could not be reached within a realistic rate range given your current inputs."
        )
      ])
    });
  }

  var mid = hi;
  var midResult = hiResult;
  for (var i = 0; i < maxBisectionIters; i++) {
    mid = (lo + hi) / 2;
    midResult = evaluate(mid);
    if (Math.abs(midResult.netTakeHome - target) < tolerance) {
      return Object.assign({}, midResult, { converged: true });
    }
    if (midResult.netTakeHome < target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  var converged = Math.abs(midResult.netTakeHome - target) < tolerance;
  return Object.assign({}, midResult, {
    converged: converged,
    warnings: converged
      ? midResult.warnings
      : midResult.warnings.concat([
          lz(
            "engine.warnings.notConverged",
            "The solver did not fully converge within the iteration limit; this rate is a close approximation."
          )
        ])
  });
}

// ---------------------------------------------------------------------------
// Runtime shape validator, used by the test suite to enforce the contract
// mechanically rather than by convention (every country module, and both
// runStandardPipeline-based and hand-written calculate() implementations,
// must pass this).
// ---------------------------------------------------------------------------

function isLocalizedText(v) {
  return !!v && typeof v.key === "string" && typeof v.fallback === "string";
}

function isNumber(v) {
  return typeof v === "number" && isFinite(v);
}

/**
 * @param {import("./types.js").EngineResult} result
 * @returns {{valid: boolean, errors: string[]}}
 */
export function validateResultShape(result) {
  var errors = [];

  function requireNumber(field) {
    if (!isNumber(result[field])) errors.push("field '" + field + "' must be a finite number, got " + JSON.stringify(result[field]));
  }
  function requireString(field) {
    if (typeof result[field] !== "string") errors.push("field '" + field + "' must be a string, got " + JSON.stringify(result[field]));
  }
  // taxYear/lastVerified are nullable: the Generic/Other module has no
  // real tax authority to verify figures against (every rate is
  // user-supplied), so faking a verification date would be dishonest.
  function requireNumberOrNull(field) {
    if (result[field] !== null && !isNumber(result[field])) errors.push("field '" + field + "' must be a finite number or null, got " + JSON.stringify(result[field]));
  }
  function requireStringOrNull(field) {
    if (result[field] !== null && typeof result[field] !== "string") errors.push("field '" + field + "' must be a string or null, got " + JSON.stringify(result[field]));
  }

  [
    "grossRevenue",
    "businessExpenses",
    "netProfit",
    "incomeTax",
    "regionalTax",
    "totalTax",
    "netTakeHome",
    "effectiveTaxRate",
    "marginalTaxRate",
    "hourlyRate"
  ].forEach(requireNumber);

  requireNumberOrNull("taxYear");
  requireStringOrNull("lastVerified");
  ["homeCurrency", "billingCurrency"].forEach(requireString);

  if (typeof result.converged !== "boolean") errors.push("field 'converged' must be a boolean");

  if (!Array.isArray(result.contributions)) {
    errors.push("field 'contributions' must be an array");
  } else {
    result.contributions.forEach(function (c, i) {
      if (!isLocalizedText(c.label)) errors.push("contributions[" + i + "].label must be a LocalizedText");
      if (!isNumber(c.amount)) errors.push("contributions[" + i + "].amount must be a number");
      if (!isLocalizedText(c.explanation)) errors.push("contributions[" + i + "].explanation must be a LocalizedText");
    });
  }

  if (!Array.isArray(result.otherTaxes)) errors.push("field 'otherTaxes' must be an array");

  if (!Array.isArray(result.warnings)) {
    errors.push("field 'warnings' must be an array");
  } else {
    result.warnings.forEach(function (w, i) {
      if (!isLocalizedText(w)) errors.push("warnings[" + i + "] must be a LocalizedText");
    });
  }

  if (!Array.isArray(result.steps)) {
    errors.push("field 'steps' must be an array");
  } else {
    result.steps.forEach(function (s, i) {
      if (!isLocalizedText(s.label)) errors.push("steps[" + i + "].label must be a LocalizedText");
      if (!isNumber(s.value)) errors.push("steps[" + i + "].value must be a number");
      if (!isLocalizedText(s.explanation)) errors.push("steps[" + i + "].explanation must be a LocalizedText");
    });
  }

  if (result.nextBracket !== null) {
    if (typeof result.nextBracket !== "object") {
      errors.push("field 'nextBracket' must be null or an object");
    } else {
      if (!isNumber(result.nextBracket.amountToNext)) errors.push("nextBracket.amountToNext must be a number");
      if (!isNumber(result.nextBracket.nextRate)) errors.push("nextBracket.nextRate must be a number");
    }
  }

  if (result.quarterlyEstimatedTax !== null && !Array.isArray(result.quarterlyEstimatedTax)) {
    errors.push("field 'quarterlyEstimatedTax' must be null or an array");
  }

  if (!result.hours || typeof result.hours.effectiveBillableHours !== "number") {
    errors.push("field 'hours' must be a HoursDetail object with a numeric effectiveBillableHours");
  }

  return { valid: errors.length === 0, errors: errors };
}
