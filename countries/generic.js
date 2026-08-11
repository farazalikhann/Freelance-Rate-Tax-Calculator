/**
 * countries/generic.js
 * ---------------------------------------------------------------------------
 * Generic / Other: the honest fallback for every country this calculator
 * doesn't have a dedicated module for. Instead of guessing at a real tax
 * system, it asks the user directly for their own effective income tax
 * rate and social contribution rate (both flat percentages of net
 * profit) and applies them exactly as given — no brackets, no thresholds,
 * no assumptions. Accuracy here means "does exactly what the user told
 * it to," not "matches a real tax system."
 *
 * Uses ISO 3166-1's reserved "user-assigned" code XX, since this isn't a
 * real country. Home currency defaults to USD (see notes) since there's
 * no real country to derive it from; users whose actual home currency
 * differs should set the billing currency to their real currency instead.
 *
 * No TAX_YEAR/LAST_VERIFIED figures to source here — there's nothing to
 * verify against an external authority, since every rate is user-supplied.
 * ---------------------------------------------------------------------------
 */

import { lz, makeStep, makeContribution, runStandardPipeline } from "../engine/core.js";

export var generic = {
  metadata: {
    code: "XX",
    currency: "USD",
    taxYear: null,
    sourceUrls: [],
    lastVerified: null
  },

  regions: {},

  filingStatuses: [{ value: "individual", label: lz("generic.filingStatus.individual", "Individual") }],

  businessStructures: [{ value: "general", label: lz("generic.businessStructure.general", "General") }],

  notes: [
    lz(
      "generic.notes.userSupplied",
      "This is a manual fallback: you supply your own effective tax rate and social contribution rate, applied flatly to net profit. Nothing here is verified against an actual tax authority — use it only as a rough estimate for a country not yet supported."
    ),
    lz(
      "generic.notes.usdOnly",
      "This module always computes in US dollars. If your real home currency is different, set the billing currency to your actual currency and treat the results as an approximate equivalent."
    ),
    lz(
      "generic.notes.noBrackets",
      "There's no progressive bracket structure, no standard deduction, and no distinction between income tax and social contributions beyond what you've entered — the effective rate you provide is applied directly."
    )
  ],

  socialContributions: function (netProfit, context) {
    if (netProfit <= 0) return [];
    var ratePercent = (context.options && context.options.socialContributionRatePercent) || 0;
    if (ratePercent <= 0) return [];
    return [
      makeContribution(
        lz("generic.contrib.social", "Social contributions (your rate)"),
        netProfit * (ratePercent / 100),
        lz("generic.contrib.socialExplain", "Flat rate you entered, applied directly to net profit.")
      )
    ];
  },

  incomeTax: function (taxableIncome, context) {
    var ratePercent = (context.options && context.options.effectiveTaxRatePercent) || 0;
    return Math.max(0, taxableIncome) * (ratePercent / 100);
  },

  deductions: function (context) {
    var healthInsuranceAnnual = Math.max(0, context.healthInsuranceAnnual || 0);
    var retirementAnnual = Math.max(0, context.retirementAnnual || 0);
    return {
      taxableIncome: context.netProfit,
      cashOutflows: healthInsuranceAnnual + retirementAnnual,
      extraSteps: [
        makeStep(
          lz("generic.steps.healthInsurance", "Health insurance premiums"),
          -healthInsuranceAnnual,
          lz("generic.steps.healthInsuranceExplain", "Cash outflow only — no deductibility rules are modeled here.")
        ),
        makeStep(
          lz("generic.steps.retirement", "Retirement contributions"),
          -retirementAnnual,
          lz("generic.steps.retirementExplain", "Cash outflow only — no deductibility rules are modeled here.")
        )
      ]
    };
  },

  otherTaxes: function () {
    return [];
  },

  marginalTaxRate: function (taxableIncome, context) {
    if (taxableIncome <= 0) return 0;
    return ((context.options && context.options.effectiveTaxRatePercent) || 0) / 100;
  },

  nextBracket: function () {
    return null;
  },

  quarterlyEstimatedTax: function () {
    return null;
  },

  calculate: function (input) {
    return runStandardPipeline(this, input);
  }
};
