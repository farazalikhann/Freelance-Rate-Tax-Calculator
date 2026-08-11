/**
 * tests/lib/fixtures.js
 * ---------------------------------------------------------------------------
 * Shared input builders for test files: a baseline CalcInput and an
 * identity (same-currency, no FX cost) FxContext, both overridable.
 * ---------------------------------------------------------------------------
 */

export function baseInput(overrides) {
  var input = {
    mode: "forward",
    targetTakeHome: 0,
    hourlyRate: 0,
    region: "",
    filingStatus: "single",
    businessStructure: "soleProprietor",
    dependants: 0,
    hours: {
      mode: "total",
      weeklyHours: 40,
      totalHoursDirect: 2000,
      vacationWeeks: 0,
      publicHolidays: 0,
      sickDays: 0,
      nonBillablePercent: 0,
      bufferPercent: 0
    },
    expenses: {
      software: 0,
      hardware: 0,
      insurance: 0,
      coworking: 0,
      marketing: 0,
      subcontractors: 0,
      education: 0,
      travel: 0
    },
    healthInsuranceAnnual: 0,
    retirementAnnual: 0,
    options: { qbiEnabled: true }
  };

  return deepMerge(input, overrides || {});
}

export function identityFx(overrides) {
  var fx = {
    homeCurrency: "USD",
    billingCurrency: "USD",
    fxRate: 1,
    fxSpreadPercent: 0,
    paymentProcessingFeePercent: 0
  };
  return Object.assign({}, fx, overrides || {});
}

function deepMerge(base, overrides) {
  var result = Object.assign({}, base);
  Object.keys(overrides).forEach(function (key) {
    var value = overrides[key];
    if (value && typeof value === "object" && !Array.isArray(value) && base[key] && typeof base[key] === "object") {
      result[key] = deepMerge(base[key], value);
    } else {
      result[key] = value;
    }
  });
  return result;
}
