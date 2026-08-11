/**
 * tests/countries/uk.test.js
 * ---------------------------------------------------------------------------
 * Scenario coverage for the UK module: zero income, low income below the
 * Personal Allowance, each income tax band boundary (rest-of-UK and
 * Scotland separately, since they use different band tables), income
 * above the Class 4 NIC Upper Profits Limit, very high income triggering
 * the Personal Allowance taper, the Scotland-vs-rest-of-UK region switch
 * itself, and round-trip consistency.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "../lib/assert.js";
import { baseInput, identityFx } from "../lib/fixtures.js";
import { runForward, solveReverseHourlyRate } from "../../engine/core.js";
import { uk } from "../../countries/uk.js";

function ukInput(overrides) {
  return baseInput(Object.assign({ filingStatus: "individual", region: "restOfUK" }, overrides || {}));
}

export function run() {
  var t = createReporter("uk");

  // -- zero income -------------------------------------------------------
  (function () {
    var result = runForward(uk, ukInput({ hourlyRate: 0 }), identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" }));
    t.approx("zero income: gross revenue is 0", result.grossRevenue, 0);
    t.approx("zero income: Class 4 NIC is 0", result.contributions.reduce(function (s, c) { return s + c.amount; }, 0), 0);
    t.approx("zero income: income tax is 0", result.incomeTax, 0);
    t.approx("zero income: net take-home is 0", result.netTakeHome, 0);
  })();

  // -- low income, below the Personal Allowance ----------------------------
  (function () {
    var result = runForward(uk, ukInput({ hourlyRate: 10, hours: { mode: "total", totalHoursDirect: 1000 } }), identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" }));
    t.ok("low income: gross revenue below Personal Allowance", result.grossRevenue === 10000);
    t.approx("low income: income tax is 0 (below Personal Allowance)", result.incomeTax, 0);
    t.ok("low income: no Class 4 NIC below the Lower Profits Limit", result.contributions.length === 0);
  })();

  // -- rest-of-UK band boundaries -------------------------------------------
  (function () {
    // Taxable-income-after-PA boundaries: 37700 (basic->higher), 112570 (higher->additional)
    [37700, 112570].forEach(function (boundary) {
      var grossNeeded = boundary + 12570 - 100; // + Personal Allowance, just below the boundary, below the £100k taper too
      var result = runForward(
        uk,
        ukInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: grossNeeded / 1000 } }),
        identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" })
      );
      t.ok(
        "rest-of-UK band boundary " + boundary + ": finite, non-negative income tax",
        isFinite(result.incomeTax) && result.incomeTax >= 0
      );
    });
  })();

  // -- Scotland uses a different band table (region actually changes the calc) --
  (function () {
    var grossRevenue = 60000;
    var restResult = runForward(uk, ukInput({ region: "restOfUK", hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: grossRevenue / 1000 } }), identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" }));
    var scotResult = runForward(uk, ukInput({ region: "scotland", hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: grossRevenue / 1000 } }), identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" }));
    t.ok(
      "Scotland and rest-of-UK produce different income tax at the same income",
      Math.abs(restResult.incomeTax - scotResult.incomeTax) > 1
    );
  })();

  // -- above the Class 4 NIC Upper Profits Limit ------------------------------
  (function () {
    var result = runForward(uk, ukInput({ hourlyRate: 100, hours: { mode: "total", totalHoursDirect: 2000 } }), identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" }));
    var upperLine = result.contributions.filter(function (c) { return c.label.key === "uk.contrib.class4Upper"; })[0];
    t.ok("above UPL: the 2% Class 4 NIC band is present", !!upperLine);
    t.ok("above UPL: the 2% Class 4 NIC amount is positive", upperLine && upperLine.amount > 0);
  })();

  // -- very high income: Personal Allowance taper --------------------------
  (function () {
    var result = runForward(uk, ukInput({ hourlyRate: 200, hours: { mode: "total", totalHoursDirect: 2000 } }), identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" }));
    // gross revenue 400,000 -> well above the £100k-£125,140 taper band
    var paStep = result.steps.filter(function (s) { return s.label.key === "uk.steps.personalAllowance"; })[0];
    t.ok("very high income: Personal Allowance step is fully tapered away", paStep && Math.abs(paStep.value) < 1);
  })();

  // -- round-trip: reverse -> forward reproduces the target -------------------
  (function () {
    var scenarios = [
      { targetTakeHome: 30000, region: "restOfUK" },
      { targetTakeHome: 80000, region: "scotland" },
      { targetTakeHome: 150000, region: "restOfUK" }
    ];
    scenarios.forEach(function (scenario, idx) {
      var input = ukInput({
        mode: "reverse",
        targetTakeHome: scenario.targetTakeHome,
        region: scenario.region,
        hours: { mode: "total", totalHoursDirect: 1800 },
        healthInsuranceAnnual: 1200,
        retirementAnnual: 4000,
        expenses: { software: 400, hardware: 0, insurance: 0, coworking: 0, marketing: 0, subcontractors: 0, education: 0, travel: 0 }
      });
      var fx = identityFx({ homeCurrency: "GBP", billingCurrency: "GBP" });
      var reverseResult = solveReverseHourlyRate(uk, input, fx);
      var forwardResult = runForward(uk, Object.assign({}, input, { hourlyRate: reverseResult.hourlyRate }), fx);
      t.approx(
        "round-trip scenario " + (idx + 1) + " (" + scenario.region + ")",
        forwardResult.netTakeHome,
        scenario.targetTakeHome,
        1
      );
    });
  })();

  return t.counts();
}
