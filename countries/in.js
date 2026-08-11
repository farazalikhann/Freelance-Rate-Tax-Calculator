/**
 * countries/in.js
 * ---------------------------------------------------------------------------
 * India country module: self-employed professional filing under the New
 * Tax Regime (the statutory default since FY 2023-24). Implements
 * `calculate()` entirely by hand rather than using `runStandardPipeline` —
 * India's structure doesn't fit that shape, for two reasons that make it a
 * good test of the plugin interface's flexibility:
 *
 *   1. Section 44ADA presumptive taxation: an eligible professional can
 *      declare 50% of GROSS RECEIPTS as taxable profit, with no separate
 *      deduction for actual expenses at all — the pipeline's "revenue
 *      minus costs minus contributions minus deductions" shape doesn't
 *      apply. This is exactly the case the gross-receipts boundary in
 *      engine/types.js was designed for: `input.grossRevenue` here is
 *      always the true, undiminished figure (never netted of FX spread or
 *      payment processing costs), because both the ₹75 lakh eligibility
 *      threshold and the presumptive profit itself are computed on it.
 *   2. India's income tax computation is itself multi-stage in a way the
 *      shared pipeline doesn't model: progressive slabs, then a Section
 *      87A rebate that can zero out tax entirely below a threshold, then
 *      a surcharge for very high incomes, then a 4% cess on top of both.
 *
 * `taxYear` uses the same "calendar year the fiscal year starts in"
 * convention as the other modules: 2026 here means FY 2026-27 (1 April
 * 2026 - 31 March 2027), AY 2027-28.
 *
 * HOW TO UPDATE FOR A NEW TAX YEAR: bump TAX_YEAR and LAST_VERIFIED, then
 * re-derive each block in IN_CONFIG from the sources cited on it. Watch
 * the Union Budget (presented every February) for changes to slabs, the
 * 44ADA threshold, or the 87A rebate.
 *
 * SOURCES (current figures, TAX_YEAR 2026 = FY 2026-27 / AY 2027-28):
 * - New Tax Regime slabs (0% to ₹4L, 5% to ₹8L, 10% to ₹12L, 15% to ₹16L,
 *   20% to ₹20L, 25% to ₹24L, 30% above) and confirmation the Union Budget
 *   2026 made no changes to these from FY 2025-26: multiple tax-advisory
 *   summaries of Budget 2026 (Cleartax, Bajaj Finserv, Bankbazaar), cross-
 *   checked against each other.
 * - Section 87A rebate (up to ₹60,000, zeroing out tax for taxable income
 *   up to ₹12,00,000 under the new regime): same sources. Note this
 *   rebate threshold is NOT the same as the ₹75,000 standard deduction —
 *   that deduction applies to salary income only and is not applied here.
 * - Section 44ADA presumptive scheme (50% of gross receipts deemed taxable
 *   profit, no separate expense deduction; eligibility up to ₹75 lakh
 *   gross receipts if cash receipts are ≤5% of the total, else ₹50 lakh):
 *   Cleartax "Section 44ADA – Presumptive Tax Scheme for Professionals",
 *   CAclubindia "Section 44ADA: Latest Rules for Professionals (AY
 *   2026-27)".
 * - Surcharge (10% above ₹50L, 15% above ₹1Cr, 25% above ₹2Cr, capped at
 *   25% under the new regime with no 37% slab) and 4% Health & Education
 *   Cess: standard, longstanding structure confirmed across the same
 *   advisory sources above. Marginal relief on surcharge is NOT modeled
 *   (see notes).
 * - Advance tax installment schedule (15%/45%/75%/100% cumulative by 15
 *   Jun/15 Sep/15 Dec/15 Mar for regular taxpayers; presumptive-scheme
 *   taxpayers under 44ADA/44AD instead pay 100% in a single installment by
 *   15 March): Section 211 Income Tax Act, cross-checked against TaxBuddy
 *   and Cleartax's "Advance Tax FY 2026-27" guides.
 * ---------------------------------------------------------------------------
 */

import { lz, makeStep, sumCosts, splitDeductibleCosts, computeProgressiveTax, findMarginalBracket, findNextBracket } from "../engine/core.js";

var TAX_YEAR = 2026;
var LAST_VERIFIED = "2026-08-11";

var IN_CONFIG = {
  newRegimeSlabs: [
    { rate: 0.0, upTo: 400000 },
    { rate: 0.05, upTo: 800000 },
    { rate: 0.1, upTo: 1200000 },
    { rate: 0.15, upTo: 1600000 },
    { rate: 0.2, upTo: 2000000 },
    { rate: 0.25, upTo: 2400000 },
    { rate: 0.3, upTo: Infinity }
  ],
  rebate87A: {
    taxableIncomeCeiling: 1200000,
    maxRebate: 60000
  },
  presumptive44ADA: {
    profitRate: 0.5,
    thresholdDigital: 7500000, // assumes cash receipts <=5% of total
    thresholdCashHeavy: 5000000
  },
  surcharge: [
    { rate: 0.0, upTo: 5000000 },
    { rate: 0.1, upTo: 10000000 },
    { rate: 0.15, upTo: 20000000 },
    { rate: 0.25, upTo: Infinity } // new-regime cap; no 37% slab
  ],
  cessRate: 0.04,
  advanceTaxCumulative: [
    { dueDate: TAX_YEAR + "-06-15", cumulativePercent: 0.15 },
    { dueDate: TAX_YEAR + "-09-15", cumulativePercent: 0.45 },
    { dueDate: TAX_YEAR + "-12-15", cumulativePercent: 0.75 },
    { dueDate: (TAX_YEAR + 1) + "-03-15", cumulativePercent: 1.0 }
  ]
};

function surchargeRateFor(taxableIncome) {
  for (var i = 0; i < IN_CONFIG.surcharge.length; i++) {
    if (taxableIncome <= IN_CONFIG.surcharge[i].upTo) return IN_CONFIG.surcharge[i].rate;
  }
  return IN_CONFIG.surcharge[IN_CONFIG.surcharge.length - 1].rate;
}

/**
 * Computes India's full income tax liability: progressive slabs, Section
 * 87A rebate, surcharge, then 4% cess on top of both.
 * @param {number} taxableIncome
 * @returns {{baseTax:number, rebate:number, taxAfterRebate:number, surcharge:number, cess:number, total:number}}
 */
function computeIncomeTaxDetail(taxableIncome) {
  var baseTax = computeProgressiveTax(taxableIncome, IN_CONFIG.newRegimeSlabs);
  var rebate = taxableIncome <= IN_CONFIG.rebate87A.taxableIncomeCeiling ? Math.min(baseTax, IN_CONFIG.rebate87A.maxRebate) : 0;
  var taxAfterRebate = Math.max(0, baseTax - rebate);
  var surchargeRate = surchargeRateFor(taxableIncome);
  var surcharge = taxAfterRebate * surchargeRate;
  var cess = (taxAfterRebate + surcharge) * IN_CONFIG.cessRate;
  return {
    baseTax: baseTax,
    rebate: rebate,
    taxAfterRebate: taxAfterRebate,
    surcharge: surcharge,
    cess: cess,
    total: taxAfterRebate + surcharge + cess
  };
}

export var india = {
  metadata: {
    code: "IN",
    currency: "INR",
    taxYear: TAX_YEAR,
    sourceUrls: [
      "https://www.cleartax.in/s/section-44ada",
      "https://www.cleartax.in/s/advance-tax",
      "https://www.incometax.gov.in/"
    ],
    lastVerified: LAST_VERIFIED
  },

  // India levies no state-level income tax on individuals — direct tax on
  // income is a central-government-only matter.
  regions: {},

  filingStatuses: [{ value: "individual", label: lz("in.filingStatus.individual", "Individual") }],

  businessStructures: [
    { value: "presumptive44ADA", label: lz("in.businessStructure.presumptive", "Presumptive taxation (Section 44ADA)") },
    { value: "regular", label: lz("in.businessStructure.regular", "Regular (books of account, actual expenses)") }
  ],

  notes: [
    lz(
      "in.notes.newRegimeOnly",
      "The New Tax Regime is modeled (the statutory default). The Old Regime — with deductions like Section 80C and 80D — is not modeled and may be more beneficial if you have large eligible investments or insurance premiums."
    ),
    lz(
      "in.notes.noStateTax",
      "India has no state-level income tax on individuals; this is a central-government-only calculation."
    ),
    lz(
      "in.notes.gstNotModeled",
      "GST is not modeled. Export of services to foreign clients is typically zero-rated under a Letter of Undertaking (LUT), but domestic billing above the GST registration threshold may create separate obligations not reflected here."
    ),
    lz(
      "in.notes.marginalReliefNotModeled",
      "Surcharge marginal relief (which smooths the tax increase right at a surcharge threshold) is not modeled."
    ),
    lz(
      "in.notes.deductionsNotAvailable",
      "Health insurance premiums and retirement/pension contributions are not tax-deductible under the New Regime for business/professional income, so they reduce your take-home but not your taxable income."
    )
  ],

  // No mandatory social-security-style contribution for self-employed
  // professionals in India.
  socialContributions: function () {
    return [];
  },

  incomeTax: function (taxableIncome) {
    return computeIncomeTaxDetail(taxableIncome).total;
  },

  deductions: function (context) {
    // Neither health insurance nor retirement contributions are
    // deductible against business/professional income under the New
    // Regime, so taxableIncome here is just the taxable profit basis
    // computed in calculate() and passed through via context.
    return { taxableIncome: context.taxableProfitBase, cashOutflows: 0, extraSteps: [] };
  },

  marginalTaxRate: function (taxableIncome) {
    return findMarginalBracket(taxableIncome, IN_CONFIG.newRegimeSlabs).rate;
  },

  nextBracket: function (taxableIncome) {
    return findNextBracket(taxableIncome, IN_CONFIG.newRegimeSlabs);
  },

  /**
   * @param {import("../engine/types.js").CalcInput & import("../engine/types.js").CountryCalcExtras} input
   * @returns {import("../engine/types.js").CalcResult}
   */
  calculate: function (input) {
    var steps = [];
    var warnings = this.notes.slice();

    var businessExpenses = sumCosts(input.deductibleCosts);
    var costSplit = splitDeductibleCosts(input.deductibleCosts);
    steps.push(makeStep(lz("engine.steps.grossRevenue", "Gross revenue"), input.grossRevenue, lz("engine.steps.grossRevenueExplain", "Total billed to clients, converted to your home currency.")));
    steps.push(makeStep(lz("engine.steps.businessExpenses", "Business expenses"), -costSplit.expenses, lz("in.steps.businessExpensesExplain", "Software, hardware, insurance, coworking, marketing, subcontractors, education, and travel — real cash outflows regardless of tax treatment.")));
    if (costSplit.fxSpread > 0.5) {
      steps.push(makeStep(lz("engine.steps.fxSpread", "FX conversion spread"), -costSplit.fxSpread, lz("engine.steps.fxSpreadExplain", "The cut your payment provider takes converting billing currency into your home currency.")));
    }
    if (costSplit.paymentProcessing > 0.5) {
      steps.push(makeStep(lz("engine.steps.paymentProcessing", "Payment processing fees"), -costSplit.paymentProcessing, lz("engine.steps.paymentProcessingExplain", "Fees charged by your payment processor to receive client payments.")));
    }

    var realNetProfit = Math.max(0, input.grossRevenue - businessExpenses);
    steps.push(makeStep(lz("engine.steps.netProfit", "Net business profit (actual)"), realNetProfit, lz("engine.steps.netProfitExplain", "Gross revenue minus business expenses — the real cash profit, regardless of how it's taxed."), { isSubtotal: true }));

    var requestedPresumptive = input.businessStructure === "presumptive44ADA";
    var eligible = requestedPresumptive && input.grossRevenue <= IN_CONFIG.presumptive44ADA.thresholdDigital;
    if (requestedPresumptive && !eligible) {
      warnings = warnings.concat([
        lz(
          "in.warnings.presumptiveIneligible",
          "Gross receipts exceed the ₹75 lakh Section 44ADA threshold (assuming ≤5% cash receipts), so presumptive taxation isn't available — this estimate uses regular business income computation instead."
        )
      ]);
    }
    var usingPresumptive = eligible;

    var taxableProfitBase;
    if (usingPresumptive) {
      taxableProfitBase = input.grossRevenue * IN_CONFIG.presumptive44ADA.profitRate;
      steps.push(
        makeStep(
          lz("in.steps.presumptiveProfit", "Presumptive taxable profit (50% of gross receipts, Sec. 44ADA)"),
          taxableProfitBase,
          lz("in.steps.presumptiveProfitExplain", "Under Section 44ADA, taxable profit is deemed to be 50% of gross receipts — actual expenses aren't separately deducted for tax purposes."),
          { isSubtotal: true, isSimplification: true }
        )
      );
    } else {
      taxableProfitBase = realNetProfit;
      steps.push(
        makeStep(
          lz("in.steps.regularProfit", "Taxable business profit (regular computation)"),
          taxableProfitBase,
          lz("in.steps.regularProfitExplain", "Actual net profit, used as taxable profit under regular (non-presumptive) computation."),
          { isSubtotal: true }
        )
      );
    }

    var context = Object.assign({}, input, { netProfit: realNetProfit, taxableProfitBase: taxableProfitBase, contributions: [], contributionsTotal: 0 });
    var deductionsResult = this.deductions(context);
    var taxableIncome = deductionsResult.taxableIncome;

    var taxDetail = computeIncomeTaxDetail(taxableIncome);
    steps.push(makeStep(lz("in.steps.baseTax", "Income tax (new regime slabs)"), taxDetail.baseTax, lz("in.steps.baseTaxExplain", "Progressive slab tax on taxable income under the New Tax Regime.")));
    if (taxDetail.rebate > 0) {
      steps.push(makeStep(lz("in.steps.rebate", "Section 87A rebate"), -taxDetail.rebate, lz("in.steps.rebateExplain", "Full rebate (up to ₹60,000) when taxable income is ₹12,00,000 or below, zeroing out tax in that range.")));
    }
    if (taxDetail.surcharge > 0) {
      steps.push(makeStep(lz("in.steps.surcharge", "Surcharge"), taxDetail.surcharge, lz("in.steps.surchargeExplain", "Applies above ₹50 lakh taxable income, capped at 25% under the New Regime.")));
    }
    steps.push(makeStep(lz("in.steps.cess", "Health & Education Cess (4%)"), taxDetail.cess, lz("in.steps.cessExplain", "4% of income tax after rebate and surcharge.")));
    steps.push(makeStep(lz("in.steps.totalIncomeTax", "Total income tax"), taxDetail.total, lz("in.steps.totalIncomeTaxExplain", "Slab tax minus rebate, plus surcharge and cess."), { isSubtotal: true }));

    var healthInsuranceAnnual = Math.max(0, input.healthInsuranceAnnual || 0);
    var retirementAnnual = Math.max(0, input.retirementAnnual || 0);
    if (healthInsuranceAnnual > 0) {
      steps.push(makeStep(lz("in.steps.healthInsurance", "Health insurance premiums (not deductible, New Regime)"), -healthInsuranceAnnual, lz("in.steps.healthInsuranceExplain", "Section 80D isn't available under the New Regime — shown as a cash outflow only."), { isSimplification: true }));
    }
    if (retirementAnnual > 0) {
      steps.push(makeStep(lz("in.steps.retirement", "Retirement/pension contributions (not deductible, New Regime)"), -retirementAnnual, lz("in.steps.retirementExplain", "Section 80C isn't available under the New Regime — shown as a cash outflow only."), { isSimplification: true }));
    }

    var netTakeHome = realNetProfit - taxDetail.total - healthInsuranceAnnual - retirementAnnual;
    steps.push(makeStep(lz("engine.steps.netTakeHome", "Net take-home"), netTakeHome, lz("engine.steps.netTakeHomeExplain", "What's left after business expenses, income tax, health insurance, and retirement contributions."), { isSubtotal: true }));

    var effectiveTaxRate = input.grossRevenue > 0 ? taxDetail.total / input.grossRevenue : 0;
    var marginalTaxRate = this.marginalTaxRate(taxableIncome, context);
    var nextBracket = this.nextBracket(taxableIncome, context);
    var quarterlyEstimatedTax = this.quarterlyEstimatedTax(context, taxDetail.total);

    return {
      grossRevenue: input.grossRevenue,
      businessExpenses: businessExpenses,
      netProfit: realNetProfit,
      contributions: [],
      incomeTax: taxDetail.total,
      regionalTax: 0,
      otherTaxes: [],
      totalTax: taxDetail.total,
      netTakeHome: netTakeHome,
      effectiveTaxRate: effectiveTaxRate,
      marginalTaxRate: marginalTaxRate,
      nextBracket: nextBracket,
      quarterlyEstimatedTax: quarterlyEstimatedTax,
      warnings: warnings,
      steps: steps
    };
  },

  /**
   * Presumptive-scheme taxpayers (44ADA/44AD) pay advance tax in a single
   * installment by 15 March; regular taxpayers follow the cumulative
   * 15/45/75/100% schedule. Amounts returned are the INCREMENTAL payment
   * due at each date, not the cumulative total.
   * @param {Object} context - includes businessStructure and grossRevenue, used to re-derive 44ADA eligibility
   * @param {number} totalTax
   */
  quarterlyEstimatedTax: function (context, totalTax) {
    var usingPresumptive =
      context.businessStructure === "presumptive44ADA" && context.grossRevenue <= IN_CONFIG.presumptive44ADA.thresholdDigital;

    if (usingPresumptive) {
      var lastDue = IN_CONFIG.advanceTaxCumulative[IN_CONFIG.advanceTaxCumulative.length - 1].dueDate;
      return [{ dueDate: lastDue, amount: totalTax, label: lz("in.advanceTax.single", "Advance tax (single installment, presumptive scheme)") }];
    }

    var labels = [
      lz("in.advanceTax.q1", "Advance tax — 15% cumulative"),
      lz("in.advanceTax.q2", "Advance tax — 45% cumulative"),
      lz("in.advanceTax.q3", "Advance tax — 75% cumulative"),
      lz("in.advanceTax.q4", "Advance tax — 100% cumulative")
    ];
    var previousCumulative = 0;
    return IN_CONFIG.advanceTaxCumulative.map(function (installment, i) {
      var cumulativeAmount = totalTax * installment.cumulativePercent;
      var incremental = cumulativeAmount - previousCumulative;
      previousCumulative = cumulativeAmount;
      return { dueDate: installment.dueDate, amount: incremental, label: labels[i] };
    });
  }
};
