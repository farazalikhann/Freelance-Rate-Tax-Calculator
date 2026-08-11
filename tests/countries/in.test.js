/**
 * tests/countries/in.test.js
 * ---------------------------------------------------------------------------
 * Scenario coverage for the India module: zero income, each New Regime
 * slab boundary, the Section 87A rebate cliff (zero tax at the ceiling,
 * a sharp jump just above it), very high income triggering the 25%
 * surcharge cap, a "zero-regional-tax region" equivalent (India has no
 * state income tax at all — regions is {}), round-trip consistency for
 * both business structures, and — most importantly — a direct test that
 * FX spread and payment processing fees do NOT reduce the gross receipts
 * used for the Section 44ADA eligibility test or presumptive profit
 * calculation, per the explicit architectural requirement.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "../lib/assert.js";
import { baseInput, identityFx } from "../lib/fixtures.js";
import { runForward, solveReverseHourlyRate } from "../../engine/core.js";
import { india } from "../../countries/in.js";

function inInput(overrides) {
  return baseInput(Object.assign({ filingStatus: "individual", region: "", businessStructure: "regular" }, overrides || {}));
}

function inrFx(overrides) {
  return identityFx(Object.assign({ homeCurrency: "INR", billingCurrency: "INR" }, overrides || {}));
}

export function run() {
  var t = createReporter("in");

  // -- India has no state income tax: regions is {} -------------------------
  (function () {
    t.ok("India has no regions (no state income tax)", Object.keys(india.regions).length === 0);
    var result = runForward(india, inInput({ hourlyRate: 5000, hours: { mode: "total", totalHoursDirect: 1500 } }), inrFx());
    t.approx("India: regional tax is always 0", result.regionalTax, 0);
  })();

  // -- zero income -------------------------------------------------------
  (function () {
    var result = runForward(india, inInput({ hourlyRate: 0 }), inrFx());
    t.approx("zero income: gross revenue is 0", result.grossRevenue, 0);
    t.approx("zero income: income tax is 0", result.incomeTax, 0);
    t.approx("zero income: net take-home is 0", result.netTakeHome, 0);
  })();

  // -- New Regime slab boundaries (regular computation, no expenses) --------
  (function () {
    [400000, 800000, 1200000, 1600000, 2000000, 2400000].forEach(function (boundary) {
      var result = runForward(
        india,
        inInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: (boundary - 1000) / 1000 } }),
        inrFx()
      );
      t.ok(
        "slab boundary " + boundary + ": finite, non-negative income tax",
        isFinite(result.incomeTax) && result.incomeTax >= 0
      );
    });
  })();

  // -- Section 87A rebate: a hard cliff, not a phase-out ---------------------
  (function () {
    var atCeiling = runForward(india, inInput({ hourlyRate: 1200000, hours: { mode: "total", totalHoursDirect: 1 } }), inrFx());
    t.approx("87A rebate: total tax is exactly 0 at the ₹12,00,000 ceiling", atCeiling.incomeTax, 0, 1);

    var justAbove = runForward(india, inInput({ hourlyRate: 1200100, hours: { mode: "total", totalHoursDirect: 1 } }), inrFx());
    t.ok("87A rebate: tax jumps sharply just above the ceiling (cliff, not phase-out)", justAbove.incomeTax > 50000);
  })();

  // -- very high income: surcharge caps at 25% under the New Regime ---------
  (function () {
    var result = runForward(india, inInput({ hourlyRate: 60000000, hours: { mode: "total", totalHoursDirect: 1 } }), inrFx());
    var surchargeStep = result.steps.filter(function (s) { return s.label.key === "in.steps.surcharge"; })[0];
    t.ok("very high income: surcharge line is present", !!surchargeStep);
    // 25% surcharge on ~30% slab tax should push the effective rate well above 30% but the
    // module must never apply the old 37% surcharge slab (removed for the New Regime).
    t.ok("very high income: effective tax rate stays below 40% (25% surcharge cap, not 37%)", result.effectiveTaxRate < 0.4);
  })();

  // -- 44ADA eligibility boundary (₹75 lakh, assuming low cash receipts) ----
  (function () {
    var justEligible = runForward(
      india,
      inInput({ businessStructure: "presumptive44ADA", hourlyRate: 7500000, hours: { mode: "total", totalHoursDirect: 1 } }),
      inrFx()
    );
    t.ok(
      "44ADA: exactly at ₹75L is still eligible (no ineligibility warning)",
      justEligible.warnings.every(function (w) { return w.key !== "in.warnings.presumptiveIneligible"; })
    );

    var justOver = runForward(
      india,
      inInput({ businessStructure: "presumptive44ADA", hourlyRate: 7600000, hours: { mode: "total", totalHoursDirect: 1 } }),
      inrFx()
    );
    t.ok(
      "44ADA: just over ₹75L falls back to regular computation with a warning",
      justOver.warnings.some(function (w) { return w.key === "in.warnings.presumptiveIneligible"; })
    );
  })();

  // -- the core architectural requirement: FX/processing costs must NOT -----
  // -- reduce the gross receipts used for the 44ADA eligibility test --------
  (function () {
    // True gross receipts: ₹76,00,000 (above the ₹75L threshold on its own).
    // A 10% payment processing fee would net this down to ₹68,40,000, which
    // is comfortably BELOW the threshold — if the engine incorrectly netted
    // fees out before the eligibility test, this would wrongly appear
    // eligible for presumptive taxation. It must not.
    var input = inInput({
      businessStructure: "presumptive44ADA",
      hourlyRate: 7600000,
      hours: { mode: "total", totalHoursDirect: 1 }
    });
    var fx = inrFx({ paymentProcessingFeePercent: 10 });
    var result = runForward(india, input, fx);

    t.approx("gross-receipts boundary: grossRevenue is the TRUE undiminished figure", result.grossRevenue, 7600000, 1);
    t.ok(
      "gross-receipts boundary: 44ADA eligibility is tested against true gross receipts, not net-of-fees",
      result.warnings.some(function (w) { return w.key === "in.warnings.presumptiveIneligible"; })
    );

    var processingFeeLine = null;
    result.steps.forEach(function (s) {
      if (s.label.key === "engine.steps.paymentProcessing") processingFeeLine = s;
    });
    t.ok(
      "gross-receipts boundary: the payment processing fee appears as its own visible line item, not buried in business expenses",
      processingFeeLine && Math.abs(processingFeeLine.value) > 700000
    );
  })();

  // -- round-trip: reverse -> forward reproduces the target, both schemes ---
  (function () {
    var scenarios = [
      { targetTakeHome: 800000, businessStructure: "presumptive44ADA" },
      { targetTakeHome: 3000000, businessStructure: "regular" },
      { targetTakeHome: 10000000, businessStructure: "regular" }
    ];
    scenarios.forEach(function (scenario, idx) {
      var input = inInput({
        mode: "reverse",
        targetTakeHome: scenario.targetTakeHome,
        businessStructure: scenario.businessStructure,
        hours: { mode: "total", totalHoursDirect: 1800 },
        healthInsuranceAnnual: 30000,
        retirementAnnual: 150000,
        expenses: { software: 20000, hardware: 0, insurance: 0, coworking: 0, marketing: 0, subcontractors: 0, education: 0, travel: 0 }
      });
      var fx = inrFx();
      var reverseResult = solveReverseHourlyRate(india, input, fx);
      var forwardResult = runForward(india, Object.assign({}, input, { hourlyRate: reverseResult.hourlyRate }), fx);
      t.approx(
        "round-trip scenario " + (idx + 1) + " (" + scenario.businessStructure + ")",
        forwardResult.netTakeHome,
        scenario.targetTakeHome,
        1
      );
    });
  })();

  // -- advance tax schedule shape differs by scheme --------------------------
  (function () {
    var presumptiveResult = runForward(india, inInput({ businessStructure: "presumptive44ADA", hourlyRate: 3000, hours: { mode: "total", totalHoursDirect: 1500 } }), inrFx());
    t.ok("presumptive scheme: advance tax is a single installment", presumptiveResult.quarterlyEstimatedTax.length === 1);

    var regularResult = runForward(india, inInput({ businessStructure: "regular", hourlyRate: 3000, hours: { mode: "total", totalHoursDirect: 1500 } }), inrFx());
    t.ok("regular scheme: advance tax has 4 cumulative installments", regularResult.quarterlyEstimatedTax.length === 4);
    var sum = regularResult.quarterlyEstimatedTax.reduce(function (s, q) { return s + q.amount; }, 0);
    t.approx("regular scheme: installments sum to total tax", sum, regularResult.totalTax, 0.01);
  })();

  return t.counts();
}
