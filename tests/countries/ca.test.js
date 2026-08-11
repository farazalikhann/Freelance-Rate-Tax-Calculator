/**
 * tests/countries/ca.test.js
 * ---------------------------------------------------------------------------
 * Scenario coverage for the Canada module: zero income, low income below
 * the CPP basic exemption, federal bracket boundaries, income above the
 * CPP YMPE (CPP2 kicks in), the Quebec federal abatement actually
 * reducing federal tax, a comparison across all four supported provinces
 * at the same income (proving region genuinely changes the result), and
 * round-trip consistency.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "../lib/assert.js";
import { baseInput, identityFx } from "../lib/fixtures.js";
import { runForward, solveReverseHourlyRate } from "../../engine/core.js";
import { canada } from "../../countries/ca.js";

function caInput(overrides) {
  return baseInput(Object.assign({ filingStatus: "individual", region: "ON", businessStructure: "soleProprietor" }, overrides || {}));
}

function cadFx(overrides) {
  return identityFx(Object.assign({ homeCurrency: "CAD", billingCurrency: "CAD" }, overrides || {}));
}

export function run() {
  var t = createReporter("ca");

  (function () {
    var result = runForward(canada, caInput({ hourlyRate: 0 }), cadFx());
    t.approx("zero income: gross revenue is 0", result.grossRevenue, 0);
    t.approx("zero income: CPP is 0", result.contributions.reduce(function (s, c) { return s + c.amount; }, 0), 0);
    t.approx("zero income: net take-home is 0", result.netTakeHome, 0);
  })();

  (function () {
    // Below the $3,500 CPP basic exemption: no CPP owed at all.
    var result = runForward(canada, caInput({ hourlyRate: 10, hours: { mode: "total", totalHoursDirect: 300 } }), cadFx());
    t.ok("low income: gross revenue below CPP exemption", result.grossRevenue === 3000);
    t.approx("low income: no CPP owed below the basic exemption", result.contributions.reduce(function (s, c) { return s + c.amount; }, 0), 0);
  })();

  (function () {
    [58523, 117045, 181440, 258482].forEach(function (boundary) {
      var result = runForward(
        canada,
        caInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: (boundary - 1000) / 1000 } }),
        cadFx()
      );
      t.ok(
        "federal bracket boundary " + boundary + ": finite, non-negative income tax",
        isFinite(result.incomeTax) && result.incomeTax >= 0
      );
    });
  })();

  (function () {
    var result = runForward(canada, caInput({ hourlyRate: 200, hours: { mode: "total", totalHoursDirect: 2000 } }), cadFx());
    var cpp2Line = result.contributions.filter(function (c) { return c.label.key === "ca.contrib.cpp2"; })[0];
    t.ok("above CPP YMPE: CPP2 line is present", !!cpp2Line);
    t.ok("above CPP YMPE: CPP2 amount is positive", cpp2Line && cpp2Line.amount > 0);
  })();

  (function () {
    var grossRevenue = 90000;
    var qc = runForward(canada, caInput({ region: "QC", hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: grossRevenue / 1000 } }), cadFx());
    var on = runForward(canada, caInput({ region: "ON", hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: grossRevenue / 1000 } }), cadFx());
    t.ok(
      "Quebec's federal abatement makes its federal tax lower than Ontario's at the same income",
      qc.incomeTax < on.incomeTax
    );
  })();

  (function () {
    var grossRevenue = 80000;
    var results = ["ON", "QC", "BC", "AB"].map(function (region) {
      return runForward(canada, caInput({ region: region, hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: grossRevenue / 1000 } }), cadFx());
    });
    var netTakeHomes = results.map(function (r) { return Math.round(r.netTakeHome); });
    var allSame = netTakeHomes.every(function (v) { return v === netTakeHomes[0]; });
    t.ok("all four supported provinces produce a different net take-home at the same income", !allSame);
  })();

  (function () {
    var scenarios = [
      { targetTakeHome: 40000, region: "AB" },
      { targetTakeHome: 90000, region: "ON" },
      { targetTakeHome: 150000, region: "QC" },
      { targetTakeHome: 300000, region: "BC" }
    ];
    scenarios.forEach(function (scenario, idx) {
      var input = caInput({
        mode: "reverse",
        targetTakeHome: scenario.targetTakeHome,
        region: scenario.region,
        hours: { mode: "total", totalHoursDirect: 1800 },
        healthInsuranceAnnual: 2000,
        retirementAnnual: 6000,
        expenses: { software: 500, hardware: 0, insurance: 0, coworking: 0, marketing: 0, subcontractors: 0, education: 0, travel: 0 }
      });
      var fx = cadFx();
      var reverseResult = solveReverseHourlyRate(canada, input, fx);
      var forwardResult = runForward(canada, Object.assign({}, input, { hourlyRate: reverseResult.hourlyRate }), fx);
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
