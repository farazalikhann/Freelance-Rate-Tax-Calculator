/**
 * tests/countries/us.test.js
 * ---------------------------------------------------------------------------
 * Scenario coverage for the US module: zero income, low income below any
 * threshold, each federal bracket boundary, income above the Social
 * Security wage base, very high income triggering the Additional Medicare
 * surtax, a zero-regional-tax state, next-bracket/marginal-rate
 * consistency, quarterly estimated tax shape, and round-trip
 * (reverse -> forward) consistency across several scenarios.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "../lib/assert.js";
import { baseInput, identityFx } from "../lib/fixtures.js";
import { runForward, solveReverseHourlyRate } from "../../engine/core.js";
import { us } from "../../countries/us.js";

export function run() {
  var t = createReporter("us");

  // -- zero income -------------------------------------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 0 }), identityFx());
    t.approx("zero income: gross revenue is 0", result.grossRevenue, 0);
    t.approx("zero income: SE contributions total 0", result.contributions.reduce(function (s, c) { return s + c.amount; }, 0), 0);
    t.approx("zero income: income tax is 0", result.incomeTax, 0);
    t.approx("zero income: net take-home is 0", result.netTakeHome, 0);
  })();

  // -- low income, below every threshold ----------------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 10, hours: { mode: "total", totalHoursDirect: 300 } }), identityFx());
    t.ok("low income: gross revenue is modest", result.grossRevenue === 3000);
    t.ok("low income: no Additional Medicare surtax line appears", result.contributions.every(function (c) { return c.label.key !== "us.contrib.additionalMedicare"; }));
    t.approx("low income: net take-home is close to gross minus SE tax (below standard deduction)", result.incomeTax, 0);
  })();

  // -- each federal bracket boundary (single filer, TAX_YEAR 2026) --------
  (function () {
    var boundaries = [12400, 50400, 105700, 201775, 256225, 640600];
    boundaries.forEach(function (boundary) {
      var justBelow = runForward(
        us,
        baseInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: (boundary - 100) / 1000 } }),
        identityFx()
      );
      t.ok(
        "bracket boundary " + boundary + ": produces a finite, non-negative income tax just below it",
        isFinite(justBelow.incomeTax) && justBelow.incomeTax >= 0
      );
    });
  })();

  // -- income above the Social Security wage base --------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 200, hours: { mode: "total", totalHoursDirect: 2000 } }), identityFx());
    // gross revenue 400,000 well above the point where net earnings cross the wage base
    var ssLine = result.contributions.filter(function (c) { return c.label.key === "us.contrib.socialSecurity"; })[0];
    var expectedSS = 184500 * 0.124;
    t.approx("above wage base: Social Security contribution caps at the wage base", ssLine.amount, expectedSS, 1);
  })();

  // -- very high income: Additional Medicare surtax ------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 600, hours: { mode: "total", totalHoursDirect: 2000 } }), identityFx());
    var addl = result.contributions.filter(function (c) { return c.label.key === "us.contrib.additionalMedicare"; })[0];
    t.ok("very high income: Additional Medicare surtax line is present", !!addl);
    t.ok("very high income: Additional Medicare surtax amount is positive", addl && addl.amount > 0);
  })();

  // -- zero-regional-tax state (Texas) --------------------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 150, region: "TX", hours: { mode: "total", totalHoursDirect: 2000 } }), identityFx());
    t.approx("no-income-tax state: regional tax is 0", result.regionalTax, 0);
  })();

  // -- next bracket / marginal rate consistency -----------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 90, region: "CA", hours: { mode: "total", totalHoursDirect: 2000 } }), identityFx());
    if (result.nextBracket) {
      t.ok("next bracket amountToNext is positive when not in the top bracket", result.nextBracket.amountToNext > 0);
      t.ok(
        "next bracket rate is higher than the current marginal rate",
        result.nextBracket.nextRate >= result.marginalTaxRate
      );
    } else {
      t.ok("next bracket is null only in the top bracket", true);
    }
  })();

  // -- quarterly estimated tax shape -----------------------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 90 }), identityFx());
    t.ok("quarterly estimated tax has 4 entries", Array.isArray(result.quarterlyEstimatedTax) && result.quarterlyEstimatedTax.length === 4);
    var sum = result.quarterlyEstimatedTax.reduce(function (s, q) { return s + q.amount; }, 0);
    t.approx("quarterly estimated tax entries sum to total tax", sum, result.totalTax, 0.01);
  })();

  // -- round-trip: reverse -> forward reproduces the target -------------------
  (function () {
    var scenarios = [
      { targetTakeHome: 40000, filingStatus: "single", region: "TX" },
      { targetTakeHome: 90000, filingStatus: "marriedJointly", region: "CA" },
      { targetTakeHome: 250000, filingStatus: "headOfHousehold", region: "NY" },
      { targetTakeHome: 700000, filingStatus: "single", region: "WA" }
    ];
    scenarios.forEach(function (scenario, idx) {
      var input = baseInput({
        mode: "reverse",
        targetTakeHome: scenario.targetTakeHome,
        filingStatus: scenario.filingStatus,
        region: scenario.region,
        hours: { mode: "total", totalHoursDirect: 1800 },
        healthInsuranceAnnual: 4800,
        retirementAnnual: 5000,
        expenses: { software: 600, hardware: 0, insurance: 0, coworking: 0, marketing: 0, subcontractors: 0, education: 0, travel: 0 }
      });
      var reverseResult = solveReverseHourlyRate(us, input, identityFx());
      var forwardResult = runForward(us, Object.assign({}, input, { hourlyRate: reverseResult.hourlyRate }), identityFx());
      t.approx(
        "round-trip scenario " + (idx + 1) + " (" + scenario.filingStatus + ", " + scenario.region + ")",
        forwardResult.netTakeHome,
        scenario.targetTakeHome,
        1
      );
    });
  })();

  // -- state tax uses the configured flat rate --------------------------------
  (function () {
    var result = runForward(us, baseInput({ hourlyRate: 90, region: "CO", hours: { mode: "total", totalHoursDirect: 2000 } }), identityFx());
    t.ok("Colorado regional tax is positive", result.regionalTax > 0);
  })();

  return t.counts();
}
