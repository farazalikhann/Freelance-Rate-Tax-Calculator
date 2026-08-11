/**
 * ui/insights.js
 * ---------------------------------------------------------------------------
 * Derived-insight computations built by calling the engine repeatedly, not
 * new tax logic of their own: the freelance-vs-salaried comparison and the
 * sensitivity curve (net take-home across a range of hourly rates). Both
 * are generic across every country module — neither needs country-specific
 * code, which is itself a small proof that the engine boundary holds up
 * for derived features, not just the core calculation.
 * ---------------------------------------------------------------------------
 */

import { runForward } from "../engine/core.js";

/**
 * Runs a country module's calculate() directly against a candidate salary
 * (bypassing the hours/currency layer entirely — salary is a direct
 * annual figure, not hours x rate), with zero business expenses and zero
 * health/retirement cash outflows, since those are handled as a separate
 * informational figure rather than folded into the solved salary itself.
 */
function calculateForSalary(module, input, salary) {
  var countryInput = Object.assign({}, input, {
    grossRevenue: Math.max(0, salary),
    deductibleCosts: [],
    healthInsuranceAnnual: 0,
    retirementAnnual: 0,
    hoursDetail: { weeksWorked: 52, totalWorkingHours: 2080, effectiveBillableHours: 2080 }
  });
  return module.calculate(countryInput);
}

/**
 * Estimates the gross full-time salary an employee would need to match a
 * freelancer's actual net take-home.
 *
 * Approximation, clearly caveated in the UI: this assumes the freelancer
 * would only bear roughly HALF of whatever "social contributions" this
 * country module reports directly (the other half paid by an employer on
 * top of salary, mirroring how self-employment tax/NIC/CPP typically
 * split into employee- and employer-equivalent halves). For countries
 * where the module's contributions aren't actually employer-split this
 * way (Australia's Medicare levy, for example, is identical whether
 * employed or self-employed), the comparison degrades gracefully to
 * mostly reflecting the income-tax and business-expense differences
 * rather than a genuine payroll-tax split — real for what it models, but
 * not a substitute for country-specific payroll tax rules.
 *
 * @param {import("../engine/types.js").CountryModule} module
 * @param {import("../engine/types.js").CalcInput} input
 * @param {number} targetTakeHome - the freelancer's actual net take-home, home currency
 * @returns {{salary: number, converged: boolean, employerBenefitsValue: number}}
 */
export function estimateEquivalentSalary(module, input, targetTakeHome) {
  function netIfEmployee(salary) {
    var result = calculateForSalary(module, input, salary);
    var contributionsTotal = result.contributions.reduce(function (s, c) { return s + c.amount; }, 0);
    return result.netTakeHome + contributionsTotal / 2;
  }

  var lo = 0;
  var hi = Math.max(1, targetTakeHome * 1.5);
  var iterExpand = 0;
  while (netIfEmployee(hi) < targetTakeHome && iterExpand < 40) {
    hi *= 2;
    iterExpand++;
  }

  var converged = netIfEmployee(hi) >= targetTakeHome;
  var mid = hi;
  if (converged) {
    for (var i = 0; i < 60; i++) {
      mid = (lo + hi) / 2;
      var net = netIfEmployee(mid);
      if (Math.abs(net - targetTakeHome) < 1) break;
      if (net < targetTakeHome) lo = mid; else hi = mid;
    }
  }

  var employerBenefitsValue = Math.max(0, input.healthInsuranceAnnual || 0) + Math.max(0, input.retirementAnnual || 0);

  return { salary: mid, converged: converged, employerBenefitsValue: employerBenefitsValue };
}

/**
 * Samples net take-home across a range of hourly rates around the current
 * one, for a sensitivity chart. Always forward-mode evaluation — even
 * when the caller is in reverse mode, the curve is about "what happens as
 * rate varies," which is inherently a forward question.
 *
 * @param {import("../engine/types.js").CountryModule} module
 * @param {import("../engine/types.js").CalcInput} input
 * @param {Object} fxContext
 * @param {number} centerRate - billing currency
 * @param {number} [numPoints]
 * @returns {{rate: number, netTakeHome: number}[]}
 */
export function generateSensitivityCurve(module, input, fxContext, centerRate, numPoints) {
  numPoints = numPoints || 9;
  var safeCenterRate = Math.max(1, centerRate);
  var lowRate = safeCenterRate * 0.5;
  var highRate = safeCenterRate * 1.5;
  var step = (highRate - lowRate) / (numPoints - 1);

  var points = [];
  for (var i = 0; i < numPoints; i++) {
    var rate = lowRate + step * i;
    var result = runForward(module, Object.assign({}, input, { hourlyRate: rate }), fxContext);
    points.push({ rate: rate, netTakeHome: result.netTakeHome });
  }
  return points;
}
