/**
 * countries/au.js
 * ---------------------------------------------------------------------------
 * Australia country module: sole trader lodging an individual tax return.
 * Uses runStandardPipeline. Australia is structurally the simplest country
 * here — no state income tax (individual income tax is federal-only) and
 * no mandatory social-security-style contribution for the self-employed
 * (superannuation is compulsory for employers paying employees, but NOT
 * for sole traders paying themselves) — so `regions` is {} and
 * `socialContributions` normally returns just the Medicare levy, modeled
 * as a contribution rather than folded into income tax since it's a
 * separate, named line on a real Australian tax return.
 *
 * `taxYear` uses the same "calendar year the fiscal year starts in"
 * convention as the other modules: 2026 here means the Australian income
 * year 2026-27 (1 July 2026 - 30 June 2027).
 *
 * HOW TO UPDATE FOR A NEW TAX YEAR: bump TAX_YEAR and LAST_VERIFIED, then
 * re-derive each block from the sources cited below. The ATO publishes
 * updated thresholds ahead of each 1 July.
 *
 * SOURCES (current figures, TAX_YEAR 2026 = income year 2026-27):
 * - Resident individual tax brackets (0% to $18,200, 15% to $45,000, 30%
 *   to $135,000, 37% to $190,000, 45% above), including the legislated
 *   step-down of the second bracket to 15% from 1 July 2026: multiple
 *   2026-27 tax bracket summaries (superguide.com.au, wagecalculator.com.au,
 *   austax.tools), cross-checked against each other.
 * - Medicare levy (2% of taxable income) with the low-income shade-in
 *   (0% up to $28,011, phasing in at 10% of the excess over $28,011 until
 *   the full 2% applies at approximately $35,014): ATO Medicare levy
 *   guidance, cross-checked against austax.tools' 2026-27 Medicare levy
 *   threshold page.
 * - Medicare Levy Surcharge (MLS) base threshold for singles ($105,000 for
 *   2026-27, up from $101,000 in 2025-26): ATO MLS income thresholds page,
 *   cross-checked against mlscalculator.com.au. The real MLS has three
 *   rate tiers (1%/1.25%/1.5%); this module simplifies to a single flat
 *   1.5% above the threshold when the "no private hospital cover" toggle
 *   is set, since the exact 2026-27 tier boundaries weren't independently
 *   confirmed — see notes. This module only models the SINGLE threshold,
 *   not the family threshold.
 * - PAYG instalment due dates (28 Oct/28 Feb/28 Apr/28 Jul): standard ATO
 *   quarterly instalment schedule for individuals.
 * ---------------------------------------------------------------------------
 */

import { lz, makeStep, makeContribution, computeProgressiveTax, findMarginalBracket, findNextBracket, runStandardPipeline } from "../engine/core.js";

var TAX_YEAR = 2026;
var LAST_VERIFIED = "2026-08-11";

var AU_CONFIG = {
  federalBrackets: [
    { rate: 0.0, upTo: 18200 },
    { rate: 0.15, upTo: 45000 },
    { rate: 0.3, upTo: 135000 },
    { rate: 0.37, upTo: 190000 },
    { rate: 0.45, upTo: Infinity }
  ],
  medicareLevy: {
    rate: 0.02,
    lowerThreshold: 28011,
    shadeInRate: 0.1 // levy phases in at 10% of the excess over lowerThreshold until the full 2% rate applies
  },
  medicareLevySurcharge: {
    singleThreshold: 105000,
    rate: 0.015
  },
  instalmentDueDates: [
    TAX_YEAR + "-10-28",
    (TAX_YEAR + 1) + "-02-28",
    (TAX_YEAR + 1) + "-04-28",
    (TAX_YEAR + 1) + "-07-28"
  ]
};

function medicareLevyFor(taxableIncome) {
  var m = AU_CONFIG.medicareLevy;
  if (taxableIncome <= m.lowerThreshold) return 0;
  var shadeIn = m.shadeInRate * (taxableIncome - m.lowerThreshold);
  var full = m.rate * taxableIncome;
  return Math.min(shadeIn, full);
}

export var australia = {
  metadata: {
    code: "AU",
    currency: "AUD",
    taxYear: TAX_YEAR,
    sourceUrls: [
      "https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/income-you-must-declare/tax-on-individuals",
      "https://www.ato.gov.au/individuals-and-families/medicare-and-private-health-insurance/medicare-levy-surcharge/medicare-levy-surcharge-income-thresholds-and-rates"
    ],
    lastVerified: LAST_VERIFIED
  },

  // No state-level income tax in Australia.
  regions: {},

  filingStatuses: [{ value: "individual", label: lz("au.filingStatus.individual", "Individual") }],

  businessStructures: [{ value: "soleTrader", label: lz("au.businessStructure.soleTrader", "Sole trader") }],

  notes: [
    lz(
      "au.notes.noStateTax",
      "Australia has no state-level income tax; this is a federal-only calculation."
    ),
    lz(
      "au.notes.superVoluntary",
      "Superannuation Guarantee contributions are compulsory for employers paying employees, but not for sole traders paying themselves. Retirement contributions here are treated as voluntary personal super contributions."
    ),
    lz(
      "au.notes.mlsSimplified",
      "The Medicare Levy Surcharge is modeled as a flat 1.5% above the single threshold when you don't have private hospital cover. The real surcharge has three tiers (1% / 1.25% / 1.5%); only the top tier is used here, and only the single (not family) threshold is modeled."
    ),
    lz(
      "au.notes.noWorkExpenseSubstantiation",
      "Work-related expense substantiation rules and the small business income tax offset aren't modeled."
    )
  ],

  socialContributions: function (netProfit, context) {
    if (netProfit <= 0) return [];
    var levy = medicareLevyFor(netProfit);
    var lines = [];
    if (levy > 0) {
      lines.push(
        makeContribution(
          lz("au.contrib.medicareLevy", "Medicare Levy (2%)"),
          levy,
          lz("au.contrib.medicareLevyExplain", "Funds Australia's public health system; shades in above $28,011 of taxable income up to the full 2% rate.")
        )
      );
    }

    var hasCover = !context.options || context.options.hasPrivateHealthInsurance !== false;
    if (!hasCover && netProfit > AU_CONFIG.medicareLevySurcharge.singleThreshold) {
      lines.push(
        makeContribution(
          lz("au.contrib.mls", "Medicare Levy Surcharge (1.5%)"),
          netProfit * AU_CONFIG.medicareLevySurcharge.rate,
          lz(
            "au.contrib.mlsExplain",
            "Applies above ${threshold} taxable income when you don't hold private hospital cover.",
            { threshold: AU_CONFIG.medicareLevySurcharge.singleThreshold.toLocaleString("en-AU") }
          )
        )
      );
    }

    return lines;
  },

  incomeTax: function (taxableIncome) {
    return computeProgressiveTax(taxableIncome, AU_CONFIG.federalBrackets);
  },

  deductions: function (context) {
    var retirementAnnual = Math.max(0, context.retirementAnnual || 0);
    var healthInsuranceAnnual = Math.max(0, context.healthInsuranceAnnual || 0);
    var taxableIncome = Math.max(0, context.netProfit - retirementAnnual);

    return {
      taxableIncome: taxableIncome,
      cashOutflows: retirementAnnual + healthInsuranceAnnual,
      extraSteps: [
        makeStep(
          lz("au.steps.retirement", "Personal super contributions (deductible)"),
          -retirementAnnual,
          lz("au.steps.retirementExplain", "Voluntary concessional super contributions, deductible up to the annual cap (not enforced here).")
        ),
        makeStep(
          lz("au.steps.taxableIncome", "Taxable income"),
          taxableIncome,
          lz("au.steps.taxableIncomeExplain", "Australia has no general standard deduction for business income; this is net profit minus super contributions."),
          { isSubtotal: true }
        ),
        makeStep(
          lz("au.steps.healthInsurance", "Private health insurance premiums"),
          -healthInsuranceAnnual,
          lz("au.steps.healthInsuranceExplain", "Held mainly to avoid the Medicare Levy Surcharge above the income threshold — not separately tax-deductible.")
        )
      ]
    };
  },

  otherTaxes: function () {
    return [];
  },

  marginalTaxRate: function (taxableIncome) {
    return findMarginalBracket(taxableIncome, AU_CONFIG.federalBrackets).rate;
  },

  nextBracket: function (taxableIncome) {
    return findNextBracket(taxableIncome, AU_CONFIG.federalBrackets);
  },

  quarterlyEstimatedTax: function (context, totalTax) {
    var perInstalment = totalTax / 4;
    var labels = [
      lz("au.instalment.q1", "PAYG instalment 1"),
      lz("au.instalment.q2", "PAYG instalment 2"),
      lz("au.instalment.q3", "PAYG instalment 3"),
      lz("au.instalment.q4", "PAYG instalment 4")
    ];
    return AU_CONFIG.instalmentDueDates.map(function (dueDate, i) {
      return { dueDate: dueDate, amount: perInstalment, label: labels[i] };
    });
  },

  calculate: function (input) {
    return runStandardPipeline(this, input);
  }
};
