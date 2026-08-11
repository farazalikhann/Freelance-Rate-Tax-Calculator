/**
 * tests/engine.test.js
 * ---------------------------------------------------------------------------
 * Tests for engine/core.js itself: hours math, progressive bracket helpers,
 * the reverse-mode solver's doubling+bisection strategy (including the
 * unreachable-target case), the runtime shape validator, and — the
 * explicit contract test requested — that a runStandardPipeline-based
 * module (US) and a hand-written calculate() module (the minimalCountry
 * fixture) produce results with an identical shape.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "./lib/assert.js";
import { baseInput, identityFx } from "./lib/fixtures.js";
import {
  computeEffectiveHours,
  computeProgressiveTax,
  findMarginalBracket,
  findNextBracket,
  runForward,
  solveReverseHourlyRate,
  validateResultShape
} from "../engine/core.js";
import { us } from "../countries/us.js";
import { minimalCountry } from "./fixtures/minimalCountry.js";

export function run() {
  var t = createReporter("engine");

  // -- computeEffectiveHours ------------------------------------------------
  (function () {
    var weekly = computeEffectiveHours({
      mode: "weekly",
      weeklyHours: 40,
      vacationWeeks: 2,
      publicHolidays: 10,
      sickDays: 5,
      nonBillablePercent: 25,
      bufferPercent: 10
    });
    // 52 - 2 vacation - (10 holidays / 5) - (5 sick / 5) = 52 - 2 - 2 - 1 = 47
    t.approx("weekly mode: weeks worked accounts for vacation/holidays/sick days", weekly.weeksWorked, 47);
    t.approx("weekly mode: total working hours", weekly.totalWorkingHours, 40 * 47);
    t.approx(
      "weekly mode: non-billable % and buffer % both discount hours",
      weekly.effectiveBillableHours,
      40 * 47 * 0.75 * 0.9,
      0.5
    );

    var total = computeEffectiveHours({
      mode: "total",
      totalHoursDirect: 1800,
      vacationWeeks: 0,
      publicHolidays: 0,
      sickDays: 0,
      nonBillablePercent: 0,
      bufferPercent: 0
    });
    t.approx("total mode: uses the direct annual figure with no discount", total.effectiveBillableHours, 1800);
  })();

  // -- computeProgressiveTax / bracket helpers -------------------------------
  (function () {
    var brackets = [
      { rate: 0.1, upTo: 10000 },
      { rate: 0.2, upTo: 40000 },
      { rate: 0.3, upTo: Infinity }
    ];
    var expected = 10000 * 0.1 + 30000 * 0.2 + 20000 * 0.3;
    t.approx("computeProgressiveTax matches hand-computed value", computeProgressiveTax(60000, brackets), expected);
    t.approx("computeProgressiveTax at 0 income is 0", computeProgressiveTax(0, brackets), 0);
    t.approx("computeProgressiveTax at negative income is 0", computeProgressiveTax(-500, brackets), 0);

    var marginal = findMarginalBracket(15000, brackets);
    t.approx("findMarginalBracket returns the correct bracket rate", marginal.rate, 0.2);

    var next = findNextBracket(15000, brackets);
    t.ok("findNextBracket returns amountToNext and nextRate", next && next.amountToNext === 25000 && next.nextRate === 0.3);

    var topNext = findNextBracket(999999, brackets);
    t.ok("findNextBracket returns null in the top bracket", topNext === null);
  })();

  // -- reverse solver: bracket strategy --------------------------------------
  (function () {
    var input = baseInput({
      mode: "reverse",
      targetTakeHome: 60000,
      hours: { mode: "total", totalHoursDirect: 2000 }
    });
    var result = solveReverseHourlyRate(us, input, identityFx());
    t.ok("reverse solver converges for a reachable target", result.converged === true);
    t.approx("reverse solver hits the target take-home within $1", result.netTakeHome, 60000, 1);

    // Zero billable hours means gross revenue is 0 no matter what hourly
    // rate is tried, so any positive target is truly unreachable — this
    // must hit the doubling cap and report converged:false rather than
    // hang or throw.
    var impossibleInput = baseInput({
      mode: "reverse",
      targetTakeHome: 50000,
      hours: { mode: "total", totalHoursDirect: 0 }
    });
    var impossibleResult = solveReverseHourlyRate(us, impossibleInput, identityFx());
    t.ok("reverse solver reports converged:false for an unreachable target", impossibleResult.converged === false);
    t.ok(
      "reverse solver attaches a warning for an unreachable target",
      impossibleResult.warnings.some(function (w) {
        return w.key === "engine.warnings.unreachableTarget";
      })
    );

    // A target already met at hourlyRate 0 (e.g. non-positive target) should
    // short-circuit rather than search.
    var zeroInput = baseInput({ mode: "reverse", targetTakeHome: -5000 });
    var zeroResult = solveReverseHourlyRate(us, zeroInput, identityFx());
    t.ok("reverse solver short-circuits when target is already met at rate 0", zeroResult.converged === true);
    t.approx("reverse solver returns hourlyRate 0 in that case", zeroResult.hourlyRate, 0);
  })();

  // -- validateResultShape ----------------------------------------------------
  (function () {
    var forward = runForward(us, baseInput({ hourlyRate: 80 }), identityFx());
    var shapeCheck = validateResultShape(forward);
    t.ok("validateResultShape accepts a real US forward result", shapeCheck.valid, shapeCheck.errors.join("; "));

    var broken = Object.assign({}, forward, { grossRevenue: "not a number" });
    var brokenCheck = validateResultShape(broken);
    t.ok("validateResultShape rejects a malformed result", brokenCheck.valid === false);
  })();

  // -- contract test: pipeline-based vs hand-written calculate() ------------
  (function () {
    var usResult = runForward(us, baseInput({ hourlyRate: 80 }), identityFx());
    var fixtureResult = runForward(minimalCountry, baseInput({ hourlyRate: 80 }), identityFx());

    var usCheck = validateResultShape(usResult);
    var fixtureCheck = validateResultShape(fixtureResult);
    t.ok("runStandardPipeline-based module (US) passes shape validation", usCheck.valid, usCheck.errors.join("; "));
    t.ok(
      "hand-written calculate() module (fixture) passes shape validation",
      fixtureCheck.valid,
      fixtureCheck.errors.join("; ")
    );

    var usKeys = Object.keys(usResult).sort();
    var fixtureKeys = Object.keys(fixtureResult).sort();
    t.deepEqual(
      "a runStandardPipeline module and a hand-written calculate() module return identical top-level result keys",
      usKeys,
      fixtureKeys
    );
  })();

  return t.counts();
}
