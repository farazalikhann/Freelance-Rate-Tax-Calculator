/**
 * tests/countries/generic.test.js
 * ---------------------------------------------------------------------------
 * Scenario coverage for the Generic/Other fallback module: zero income,
 * that the user-supplied effective tax rate and social contribution rate
 * are applied exactly as given (no brackets, no thresholds), a
 * "zero-regional-tax region" equivalent (regions is {}), the honest
 * nullable taxYear/lastVerified (no fake verification date), and
 * round-trip consistency.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "../lib/assert.js";
import { baseInput, identityFx } from "../lib/fixtures.js";
import { runForward, solveReverseHourlyRate, validateResultShape } from "../../engine/core.js";
import { generic } from "../../countries/generic.js";

function genericInput(overrides) {
  return baseInput(
    Object.assign(
      {
        filingStatus: "individual",
        region: "",
        businessStructure: "general",
        options: { effectiveTaxRatePercent: 25, socialContributionRatePercent: 10 }
      },
      overrides || {}
    )
  );
}

function usdFx(overrides) {
  return identityFx(Object.assign({ homeCurrency: "USD", billingCurrency: "USD" }, overrides || {}));
}

export function run() {
  var t = createReporter("generic");

  (function () {
    t.ok("Generic has no regions", Object.keys(generic.regions).length === 0);
    var result = runForward(generic, genericInput({ hourlyRate: 0 }), usdFx());
    t.approx("zero income: gross revenue is 0", result.grossRevenue, 0);
    t.approx("zero income: income tax is 0", result.incomeTax, 0);
    t.approx("zero income: net take-home is 0", result.netTakeHome, 0);
  })();

  (function () {
    var result = runForward(
      generic,
      genericInput({ hourlyRate: 100, hours: { mode: "total", totalHoursDirect: 1000 }, options: { effectiveTaxRatePercent: 30, socialContributionRatePercent: 0 } }),
      usdFx()
    );
    t.approx("user-supplied effective tax rate applies exactly (30% of net profit)", result.incomeTax, result.netProfit * 0.3, 0.01);
    t.approx("marginal rate equals the flat effective rate supplied", result.marginalTaxRate, 0.3, 0.001);
  })();

  (function () {
    var result = runForward(
      generic,
      genericInput({ hourlyRate: 100, hours: { mode: "total", totalHoursDirect: 1000 }, options: { effectiveTaxRatePercent: 0, socialContributionRatePercent: 15 } }),
      usdFx()
    );
    var socialLine = result.contributions.filter(function (c) { return c.label.key === "generic.contrib.social"; })[0];
    t.approx("user-supplied social contribution rate applies exactly (15% of net profit)", socialLine.amount, result.netProfit * 0.15, 0.01);
  })();

  (function () {
    var result = runForward(generic, genericInput({ hourlyRate: 100, hours: { mode: "total", totalHoursDirect: 1000 } }), usdFx());
    t.ok("no fake tax year is invented", result.taxYear === null);
    t.ok("no fake verification date is invented", result.lastVerified === null);
    var shapeCheck = validateResultShape(result);
    t.ok("nullable taxYear/lastVerified still pass shape validation", shapeCheck.valid, shapeCheck.errors.join("; "));
  })();

  (function () {
    var scenarios = [20000, 75000, 200000];
    scenarios.forEach(function (target, idx) {
      var input = genericInput({
        mode: "reverse",
        targetTakeHome: target,
        hours: { mode: "total", totalHoursDirect: 1800 },
        healthInsuranceAnnual: 4000,
        retirementAnnual: 5000,
        options: { effectiveTaxRatePercent: 22, socialContributionRatePercent: 12 }
      });
      var fx = usdFx();
      var reverseResult = solveReverseHourlyRate(generic, input, fx);
      var forwardResult = runForward(generic, Object.assign({}, input, { hourlyRate: reverseResult.hourlyRate }), fx);
      t.approx("round-trip scenario " + (idx + 1), forwardResult.netTakeHome, target, 1);
    });
  })();

  return t.counts();
}
