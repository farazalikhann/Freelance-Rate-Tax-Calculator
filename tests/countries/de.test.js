/**
 * tests/countries/de.test.js
 * ---------------------------------------------------------------------------
 * Scenario coverage for the Germany module: zero income, income below the
 * Grundfreibetrag, continuity of the custom quadratic zone-2 tax formula
 * across zone boundaries (the thing most likely to be subtly wrong in a
 * hand-derived formula), the solidarity surcharge's Freigrenze and
 * mitigation zone, the church tax opt-in toggle, a "zero-regional-tax
 * region" equivalent (Germany has no regional income tax — regions is
 * {}), and round-trip consistency.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "../lib/assert.js";
import { baseInput, identityFx } from "../lib/fixtures.js";
import { runForward, solveReverseHourlyRate } from "../../engine/core.js";
import { germany } from "../../countries/de.js";

function deInput(overrides) {
  return baseInput(Object.assign({ filingStatus: "individual", region: "", businessStructure: "freiberufler" }, overrides || {}));
}

function eurFx(overrides) {
  return identityFx(Object.assign({ homeCurrency: "EUR", billingCurrency: "EUR" }, overrides || {}));
}

export function run() {
  var t = createReporter("de");

  (function () {
    t.ok("Germany has no regions (no regional income tax)", Object.keys(germany.regions).length === 0);
    var result = runForward(germany, deInput({ hourlyRate: 5000, hours: { mode: "total", totalHoursDirect: 1000 } }), eurFx());
    t.approx("Germany: regional tax is always 0", result.regionalTax, 0);
  })();

  (function () {
    var result = runForward(germany, deInput({ hourlyRate: 0 }), eurFx());
    t.approx("zero income: gross revenue is 0", result.grossRevenue, 0);
    t.approx("zero income: income tax is 0", result.incomeTax, 0);
    t.approx("zero income: net take-home is 0", result.netTakeHome, 0);
  })();

  (function () {
    // Below the €12,348 Grundfreibetrag: no income tax at all.
    var result = runForward(germany, deInput({ hourlyRate: 10, hours: { mode: "total", totalHoursDirect: 1000 } }), eurFx());
    t.ok("low income: gross revenue below the Grundfreibetrag", result.grossRevenue === 10000);
    t.approx("low income: income tax is 0 below the Grundfreibetrag", result.incomeTax, 0);
  })();

  (function () {
    // Continuity check: the hand-derived quadratic zone-2 formula must not
    // produce a jump discontinuity where it hands off to the flat zone-3
    // rate at €69,878, or to zone 4 at €277,826.
    [69878, 277826].forEach(function (boundary) {
      var below = runForward(germany, deInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: (boundary - 100) / 1000 } }), eurFx());
      var above = runForward(germany, deInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: (boundary + 100) / 1000 } }), eurFx());
      // Across a €200 gap in taxable income, tax owed should change by at
      // most a small multiple of the top marginal rate (45%) times that
      // gap — a real discontinuity would be a much larger, abrupt jump.
      t.ok(
        "income tax is continuous across the zone boundary at €" + boundary,
        Math.abs(above.incomeTax - below.incomeTax) < 200 * 0.45 * 2
      );
    });
  })();

  (function () {
    // Solidarity surcharge Freigrenze: no soli below €20,350 of income tax.
    var lowTax = runForward(germany, deInput({ hourlyRate: 1000, hours: { mode: "total", totalHoursDirect: 40 } }), eurFx());
    t.ok(
      "no solidarity surcharge when income tax is below the Freigrenze",
      lowTax.otherTaxes.every(function (o) { return o.label.key !== "de.other.soli"; })
    );

    // Very high income: soli should approach, but never exceed, the full 5.5%.
    var highTax = runForward(germany, deInput({ hourlyRate: 500000, hours: { mode: "total", totalHoursDirect: 1 } }), eurFx());
    var soliLine = highTax.otherTaxes.filter(function (o) { return o.label.key === "de.other.soli"; })[0];
    t.ok("solidarity surcharge applies at very high income", !!soliLine);
    t.ok("solidarity surcharge never exceeds 5.5% of income tax", soliLine && soliLine.amount <= highTax.incomeTax * 0.055 + 0.01);
  })();

  (function () {
    var input = deInput({ hourlyRate: 200, hours: { mode: "total", totalHoursDirect: 1200 }, options: { churchTaxEnabled: true } });
    var withChurch = runForward(germany, input, eurFx());
    var withoutChurch = runForward(germany, Object.assign({}, input, { options: { churchTaxEnabled: false } }), eurFx());
    t.ok(
      "church tax opt-in adds a visible line item",
      withChurch.otherTaxes.some(function (o) { return o.label.key === "de.other.church"; })
    );
    t.ok(
      "church tax is not charged when opted out",
      !withoutChurch.otherTaxes.some(function (o) { return o.label.key === "de.other.church"; })
    );
    t.ok("opting into church tax reduces net take-home", withChurch.netTakeHome < withoutChurch.netTakeHome);
  })();

  (function () {
    var scenarios = [20000, 60000, 150000];
    scenarios.forEach(function (target, idx) {
      var input = deInput({
        mode: "reverse",
        targetTakeHome: target,
        hours: { mode: "total", totalHoursDirect: 1800 },
        healthInsuranceAnnual: 3000,
        retirementAnnual: 2000,
        expenses: { software: 400, hardware: 0, insurance: 0, coworking: 0, marketing: 0, subcontractors: 0, education: 0, travel: 0 }
      });
      var fx = eurFx();
      var reverseResult = solveReverseHourlyRate(germany, input, fx);
      var forwardResult = runForward(germany, Object.assign({}, input, { hourlyRate: reverseResult.hourlyRate }), fx);
      t.approx("round-trip scenario " + (idx + 1), forwardResult.netTakeHome, target, 1);
    });
  })();

  return t.counts();
}
