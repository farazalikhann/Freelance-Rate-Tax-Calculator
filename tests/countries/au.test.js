/**
 * tests/countries/au.test.js
 * ---------------------------------------------------------------------------
 * Scenario coverage for the Australia module: zero income, income below
 * the Medicare levy lower threshold, the levy's shade-in zone, bracket
 * boundaries, a "zero-regional-tax region" equivalent (Australia has no
 * state income tax at all — regions is {}), the Medicare Levy Surcharge
 * toggle, and round-trip consistency.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "../lib/assert.js";
import { baseInput, identityFx } from "../lib/fixtures.js";
import { runForward, solveReverseHourlyRate } from "../../engine/core.js";
import { australia } from "../../countries/au.js";

function auInput(overrides) {
  return baseInput(Object.assign({ filingStatus: "individual", region: "", businessStructure: "soleTrader" }, overrides || {}));
}

function audFx(overrides) {
  return identityFx(Object.assign({ homeCurrency: "AUD", billingCurrency: "AUD" }, overrides || {}));
}

export function run() {
  var t = createReporter("au");

  (function () {
    t.ok("Australia has no regions (no state income tax)", Object.keys(australia.regions).length === 0);
    var result = runForward(australia, auInput({ hourlyRate: 5000, hours: { mode: "total", totalHoursDirect: 1000 } }), audFx());
    t.approx("Australia: regional tax is always 0", result.regionalTax, 0);
  })();

  (function () {
    var result = runForward(australia, auInput({ hourlyRate: 0 }), audFx());
    t.approx("zero income: gross revenue is 0", result.grossRevenue, 0);
    t.approx("zero income: income tax is 0", result.incomeTax, 0);
    t.approx("zero income: net take-home is 0", result.netTakeHome, 0);
  })();

  (function () {
    // Below $18,200 tax-free threshold and below the $28,011 Medicare levy threshold.
    var result = runForward(australia, auInput({ hourlyRate: 10, hours: { mode: "total", totalHoursDirect: 1500 } }), audFx());
    t.ok("low income: gross revenue below both thresholds", result.grossRevenue === 15000);
    t.approx("low income: income tax is 0 (below tax-free threshold)", result.incomeTax, 0);
    t.approx("low income: no Medicare levy below its threshold", result.contributions.reduce(function (s, c) { return s + c.amount; }, 0), 0);
  })();

  (function () {
    // Medicare levy shade-in zone: between $28,011 and ~$35,014.
    var result = runForward(australia, auInput({ hourlyRate: 30000, hours: { mode: "total", totalHoursDirect: 1 } }), audFx());
    var levyLine = result.contributions.filter(function (c) { return c.label.key === "au.contrib.medicareLevy"; })[0];
    t.ok("Medicare levy shade-in zone: levy is present but less than the full 2%", levyLine && levyLine.amount > 0 && levyLine.amount < 30000 * 0.02);
  })();

  (function () {
    [18200, 45000, 135000, 190000].forEach(function (boundary) {
      var result = runForward(
        australia,
        auInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: (boundary - 1000) / 1000 } }),
        audFx()
      );
      t.ok(
        "bracket boundary " + boundary + ": finite, non-negative income tax",
        isFinite(result.incomeTax) && result.incomeTax >= 0
      );
    });
  })();

  (function () {
    var input = auInput({
      hourlyRate: 1000,
      hours: { mode: "total", totalHoursDirect: 150 },
      options: { hasPrivateHealthInsurance: false }
    });
    var withoutCover = runForward(australia, input, audFx());
    var withCover = runForward(
      australia,
      Object.assign({}, input, { options: { hasPrivateHealthInsurance: true } }),
      audFx()
    );
    t.ok(
      "Medicare Levy Surcharge applies above the threshold without private cover",
      withoutCover.contributions.some(function (c) { return c.label.key === "au.contrib.mls"; })
    );
    t.ok(
      "having private cover avoids the surcharge at the same income",
      !withCover.contributions.some(function (c) { return c.label.key === "au.contrib.mls"; })
    );
    t.ok("MLS reduces net take-home relative to having cover", withoutCover.netTakeHome < withCover.netTakeHome);
  })();

  (function () {
    var scenarios = [30000, 80000, 200000];
    scenarios.forEach(function (target, idx) {
      var input = auInput({
        mode: "reverse",
        targetTakeHome: target,
        hours: { mode: "total", totalHoursDirect: 1800 },
        healthInsuranceAnnual: 1800,
        retirementAnnual: 5000,
        expenses: { software: 400, hardware: 0, insurance: 0, coworking: 0, marketing: 0, subcontractors: 0, education: 0, travel: 0 }
      });
      var fx = audFx();
      var reverseResult = solveReverseHourlyRate(australia, input, fx);
      var forwardResult = runForward(australia, Object.assign({}, input, { hourlyRate: reverseResult.hourlyRate }), fx);
      t.approx("round-trip scenario " + (idx + 1), forwardResult.netTakeHome, target, 1);
    });
  })();

  return t.counts();
}
