/**
 * tests/fixtures/minimalCountry.js
 * ---------------------------------------------------------------------------
 * A deliberately trivial country module that implements calculate()
 * BY HAND — it does not call runStandardPipeline. It exists solely to prove
 * the contract: "the engine only ever calls calculate(), so a hand-written
 * implementation and a runStandardPipeline-based one must be
 * indistinguishable from outside the module." See tests/engine.test.js.
 * ---------------------------------------------------------------------------
 */

import { lz, sumCosts } from "../../engine/core.js";

export var minimalCountry = {
  metadata: {
    code: "ZZ",
    currency: "USD",
    taxYear: 2026,
    sourceUrls: [],
    lastVerified: "2026-01-01"
  },
  regions: {},
  filingStatuses: [{ value: "single", label: lz("zz.filingStatus.single", "Single") }],
  notes: [],

  socialContributions: function () {
    return [];
  },
  incomeTax: function (taxableIncome) {
    return taxableIncome * 0.1;
  },
  deductions: function (context) {
    return { taxableIncome: context.netProfit, cashOutflows: 0, extraSteps: [] };
  },

  calculate: function (input) {
    var businessExpenses = sumCosts(input.deductibleCosts);
    var netProfit = Math.max(0, input.grossRevenue - businessExpenses);
    var taxableIncome = netProfit;
    var incomeTax = taxableIncome * 0.1;
    var totalTax = incomeTax;
    var netTakeHome = netProfit - totalTax;

    return {
      grossRevenue: input.grossRevenue,
      businessExpenses: businessExpenses,
      netProfit: netProfit,
      contributions: [],
      incomeTax: incomeTax,
      regionalTax: 0,
      otherTaxes: [],
      totalTax: totalTax,
      netTakeHome: netTakeHome,
      effectiveTaxRate: input.grossRevenue > 0 ? totalTax / input.grossRevenue : 0,
      marginalTaxRate: 0.1,
      nextBracket: null,
      quarterlyEstimatedTax: null,
      warnings: [],
      steps: [
        {
          label: lz("zz.steps.gross", "Gross revenue"),
          value: input.grossRevenue,
          explanation: lz("zz.steps.grossExplain", "Total billed, converted to home currency.")
        },
        {
          label: lz("zz.steps.tax", "Flat 10% tax"),
          value: -incomeTax,
          explanation: lz("zz.steps.taxExplain", "Fixture uses a flat rate rather than real brackets.")
        }
      ]
    };
  }
};
