/**
 * countries/us.js
 * ---------------------------------------------------------------------------
 * United States country module: sole proprietor / single-member LLC filing
 * Schedule C + Schedule SE. Every tax figure lives in US_CONFIG below, each
 * with a source comment — nothing is hardcoded in the functions beneath it.
 *
 * HOW TO UPDATE FOR A NEW TAX YEAR: bump TAX_YEAR and LAST_VERIFIED, then
 * re-derive each block in US_CONFIG from the sources cited on it. See the
 * project README for the full annual update checklist.
 *
 * SOURCES (current figures, TAX_YEAR 2026):
 * - Federal brackets & standard deduction: IRS Rev. Proc. 2025-32 (TY2026
 *   inflation adjustments), cross-checked against Tax Foundation's 2026
 *   federal bracket summary.
 * - Social Security wage base ($184,500): SSA announcement, Oct 24, 2025.
 * - SE tax rates (12.4% + 2.9%) and the 92.35% net earnings factor: IRC
 *   §1401/§1402, unchanged since 1990.
 * - Additional Medicare Tax (0.9% above $200k/$250k): IRC §1401(b)(2),
 *   statutory, not inflation-adjusted.
 * - QBI/Section 199A phase-out thresholds: IRS Rev. Proc. 2025-32.
 * - State effective rates: Tax Foundation's 2026 state income tax map;
 *   simplified flat effective rates, see notes below.
 * - Quarterly estimated tax due dates: standard IRS Form 1040-ES schedule
 *   for TY2026 (Apr 15 / Jun 15 / Sep 15 / Jan 15 of the following year).
 *   This is a simplified weekend-only assumption and does not account for
 *   federal holiday shifts — verify against the current Form 1040-ES
 *   instructions before relying on it.
 * ---------------------------------------------------------------------------
 */

import {
  lz,
  makeStep,
  makeContribution,
  computeProgressiveTax,
  findMarginalBracket,
  findNextBracket,
  runStandardPipeline
} from "../engine/core.js";

var TAX_YEAR = 2026;
var LAST_VERIFIED = "2026-08-11";

var US_CONFIG = {
  selfEmploymentTax: {
    netEarningsFactor: 0.9235,
    socialSecurityRate: 0.124,
    socialSecurityWageBase: 184500,
    medicareRate: 0.029,
    additionalMedicare: {
      rate: 0.009,
      thresholds: { single: 200000, marriedJointly: 250000, headOfHousehold: 200000 }
    }
  },
  standardDeduction: {
    single: 16100,
    marriedJointly: 32200,
    headOfHousehold: 24150
  },
  qbiDeduction: {
    rate: 0.2,
    phaseOut: {
      single: { start: 201750, end: 276750 },
      marriedJointly: { start: 403500, end: 553500 },
      headOfHousehold: { start: 201750, end: 276750 }
    }
  },
  federalBrackets: {
    single: [
      { rate: 0.1, upTo: 12400 },
      { rate: 0.12, upTo: 50400 },
      { rate: 0.22, upTo: 105700 },
      { rate: 0.24, upTo: 201775 },
      { rate: 0.32, upTo: 256225 },
      { rate: 0.35, upTo: 640600 },
      { rate: 0.37, upTo: Infinity }
    ],
    marriedJointly: [
      { rate: 0.1, upTo: 24800 },
      { rate: 0.12, upTo: 100800 },
      { rate: 0.22, upTo: 211400 },
      { rate: 0.24, upTo: 403550 },
      { rate: 0.32, upTo: 512450 },
      { rate: 0.35, upTo: 768700 },
      { rate: 0.37, upTo: Infinity }
    ],
    headOfHousehold: [
      { rate: 0.1, upTo: 17700 },
      { rate: 0.12, upTo: 67450 },
      { rate: 0.22, upTo: 105700 },
      { rate: 0.24, upTo: 201775 },
      { rate: 0.32, upTo: 256200 },
      { rate: 0.35, upTo: 640600 },
      { rate: 0.37, upTo: Infinity }
    ]
  },
  estimatedTaxDueDates: [
    TAX_YEAR + "-04-15",
    TAX_YEAR + "-06-15",
    TAX_YEAR + "-09-15",
    (TAX_YEAR + 1) + "-01-15"
  ],
  regions: {
    AL: { name: "Alabama", rate: 0.04 },
    AK: { name: "Alaska", rate: 0.0 },
    AZ: { name: "Arizona", rate: 0.023 },
    AR: { name: "Arkansas", rate: 0.032 },
    CA: { name: "California", rate: 0.058 },
    CO: { name: "Colorado", rate: 0.042 },
    CT: { name: "Connecticut", rate: 0.05 },
    DE: { name: "Delaware", rate: 0.045 },
    DC: { name: "District of Columbia", rate: 0.072 },
    FL: { name: "Florida", rate: 0.0 },
    GA: { name: "Georgia", rate: 0.049 },
    HI: { name: "Hawaii", rate: 0.065 },
    ID: { name: "Idaho", rate: 0.05 },
    IL: { name: "Illinois", rate: 0.049 },
    IN: { name: "Indiana", rate: 0.029 },
    IA: { name: "Iowa", rate: 0.036 },
    KS: { name: "Kansas", rate: 0.048 },
    KY: { name: "Kentucky", rate: 0.033 },
    LA: { name: "Louisiana", rate: 0.028 },
    ME: { name: "Maine", rate: 0.058 },
    MD: { name: "Maryland", rate: 0.05 },
    MA: { name: "Massachusetts", rate: 0.05 },
    MI: { name: "Michigan", rate: 0.041 },
    MN: { name: "Minnesota", rate: 0.07 },
    MS: { name: "Mississippi", rate: 0.037 },
    MO: { name: "Missouri", rate: 0.04 },
    MT: { name: "Montana", rate: 0.048 },
    NE: { name: "Nebraska", rate: 0.042 },
    NV: { name: "Nevada", rate: 0.0 },
    NH: { name: "New Hampshire", rate: 0.0 },
    NJ: { name: "New Jersey", rate: 0.05 },
    NM: { name: "New Mexico", rate: 0.042 },
    NY: { name: "New York", rate: 0.055 },
    NC: { name: "North Carolina", rate: 0.038 },
    ND: { name: "North Dakota", rate: 0.015 },
    OH: { name: "Ohio", rate: 0.02 },
    OK: { name: "Oklahoma", rate: 0.038 },
    OR: { name: "Oregon", rate: 0.08 },
    PA: { name: "Pennsylvania", rate: 0.031 },
    RI: { name: "Rhode Island", rate: 0.042 },
    SC: { name: "South Carolina", rate: 0.05 },
    SD: { name: "South Dakota", rate: 0.0 },
    TN: { name: "Tennessee", rate: 0.0 },
    TX: { name: "Texas", rate: 0.0 },
    UT: { name: "Utah", rate: 0.044 },
    VT: { name: "Vermont", rate: 0.055 },
    VA: { name: "Virginia", rate: 0.05 },
    WA: { name: "Washington", rate: 0.0 },
    WV: { name: "West Virginia", rate: 0.035 },
    WI: { name: "Wisconsin", rate: 0.048 },
    WY: { name: "Wyoming", rate: 0.0 }
  }
};

function regionRate(regionCode) {
  var region = US_CONFIG.regions[regionCode];
  return region ? region.rate : 0;
}

/**
 * @param {number} agi
 * @param {number} taxableIncomeBeforeQBI
 * @param {string} filingStatus
 * @param {boolean} enabled
 * @returns {number}
 */
function computeQBI(agi, taxableIncomeBeforeQBI, filingStatus, enabled) {
  if (!enabled || agi <= 0 || taxableIncomeBeforeQBI <= 0) return 0;
  var qbi = US_CONFIG.qbiDeduction;
  var phase = qbi.phaseOut[filingStatus];
  var factor = 1;
  if (taxableIncomeBeforeQBI > phase.start) {
    if (taxableIncomeBeforeQBI >= phase.end) {
      factor = 0;
    } else {
      factor = 1 - (taxableIncomeBeforeQBI - phase.start) / (phase.end - phase.start);
    }
  }
  return Math.max(0, Math.min(agi, taxableIncomeBeforeQBI) * qbi.rate * factor);
}

export var us = {
  metadata: {
    code: "US",
    currency: "USD",
    taxYear: TAX_YEAR,
    sourceUrls: [
      "https://www.irs.gov/pub/irs-drop/rp-25-32.pdf",
      "https://www.ssa.gov/oact/cola/cbb.html",
      "https://taxfoundation.org/data/all/state/state-income-tax-rates/"
    ],
    lastVerified: LAST_VERIFIED
  },

  regions: Object.keys(US_CONFIG.regions).reduce(function (acc, code) {
    acc[code] = { name: lz("us.region." + code, US_CONFIG.regions[code].name), rate: US_CONFIG.regions[code].rate };
    return acc;
  }, {}),

  regionLabel: lz("us.regionLabel", "State"),

  filingStatuses: [
    { value: "single", label: lz("us.filingStatus.single", "Single") },
    { value: "marriedJointly", label: lz("us.filingStatus.marriedJointly", "Married filing jointly") },
    { value: "headOfHousehold", label: lz("us.filingStatus.headOfHousehold", "Head of household") }
  ],

  businessStructures: [
    { value: "soleProprietor", label: lz("us.businessStructure.soleProprietor", "Sole proprietor / single-member LLC") }
  ],

  notes: [
    lz(
      "us.notes.stateFlatRate",
      "State tax is modeled as a single flat effective rate per state and excludes local/city income taxes (e.g. NYC, Ohio municipalities)."
    ),
    lz(
      "us.notes.qbiSimplified",
      "The QBI deduction uses a simplified SSTB-style full phase-out for all filers, rather than the wage/capital limitation that applies to non-service businesses."
    ),
    lz(
      "us.notes.dueDatesApprox",
      "Quarterly due dates assume the standard IRS schedule and don't account for federal holiday shifts in a given year."
    )
  ],

  /**
   * @param {number} netProfit
   * @param {Object} context
   * @returns {import("../engine/types.js").ContributionLine[]}
   */
  socialContributions: function (netProfit, context) {
    if (netProfit <= 0) return [];
    var se = US_CONFIG.selfEmploymentTax;
    var netEarnings = netProfit * se.netEarningsFactor;

    var lines = [];

    var ssTaxable = Math.min(netEarnings, se.socialSecurityWageBase);
    lines.push(
      makeContribution(
        lz("us.contrib.socialSecurity", "Social Security (12.4%)"),
        ssTaxable * se.socialSecurityRate,
        lz(
          "us.contrib.socialSecurityExplain",
          "12.4% of net self-employment earnings, capped at the ${wageBase} annual wage base.",
          { wageBase: se.socialSecurityWageBase.toLocaleString("en-US") }
        )
      )
    );

    lines.push(
      makeContribution(
        lz("us.contrib.medicare", "Medicare (2.9%)"),
        netEarnings * se.medicareRate,
        lz("us.contrib.medicareExplain", "2.9% of net self-employment earnings, with no cap.")
      )
    );

    var threshold = se.additionalMedicare.thresholds[context.filingStatus];
    var addlBase = Math.max(0, netEarnings - threshold);
    if (addlBase > 0) {
      lines.push(
        makeContribution(
          lz("us.contrib.additionalMedicare", "Additional Medicare Tax (0.9%)"),
          addlBase * se.additionalMedicare.rate,
          lz(
            "us.contrib.additionalMedicareExplain",
            "An extra 0.9% on net earnings above ${threshold} for your filing status.",
            { threshold: threshold.toLocaleString("en-US") }
          )
        )
      );
    }

    return lines;
  },

  /**
   * @param {number} taxableIncome
   * @param {Object} context
   * @returns {number}
   */
  incomeTax: function (taxableIncome, context) {
    return computeProgressiveTax(taxableIncome, US_CONFIG.federalBrackets[context.filingStatus]);
  },

  /**
   * @param {Object} context - includes netProfit, contributionsTotal, healthInsuranceAnnual, retirementAnnual, filingStatus, options
   * @returns {{taxableIncome: number, cashOutflows: number, extraSteps: import("../engine/types.js").StepLine[], taxableIncomeBeforeQBI: number}}
   */
  deductions: function (context) {
    var halfContributions = context.contributionsTotal / 2;
    var healthInsuranceAnnual = Math.max(0, context.healthInsuranceAnnual || 0);
    var retirementAnnual = Math.max(0, context.retirementAnnual || 0);

    var agi = Math.max(0, context.netProfit - halfContributions - healthInsuranceAnnual - retirementAnnual);
    var standardDeduction = US_CONFIG.standardDeduction[context.filingStatus];
    var taxableIncomeBeforeQBI = Math.max(0, agi - standardDeduction);

    var qbiEnabled = !context.options || context.options.qbiEnabled !== false;
    var qbi = computeQBI(agi, taxableIncomeBeforeQBI, context.filingStatus, qbiEnabled);
    var taxableIncome = Math.max(0, taxableIncomeBeforeQBI - qbi);

    var extraSteps = [
      makeStep(
        lz("us.steps.halfSeTax", "Half of self-employment tax (deductible)"),
        -halfContributions,
        lz("us.steps.halfSeTaxExplain", "The IRS lets you deduct half of your self-employment tax when computing adjusted gross income.")
      ),
      makeStep(
        lz("us.steps.healthInsurance", "Health insurance premiums"),
        -healthInsuranceAnnual,
        lz("us.steps.healthInsuranceExplain", "Self-employed health insurance premiums, deductible above the line.")
      ),
      makeStep(
        lz("us.steps.retirement", "Retirement contributions"),
        -retirementAnnual,
        lz("us.steps.retirementExplain", "SEP-IRA / Solo 401(k) style contributions, deductible above the line.")
      ),
      makeStep(
        lz("us.steps.agi", "Adjusted gross income"),
        agi,
        lz("us.steps.agiExplain", "Net profit minus half of SE tax, health insurance, and retirement contributions."),
        { isSubtotal: true }
      ),
      makeStep(
        lz("us.steps.standardDeduction", "Standard deduction"),
        -standardDeduction,
        lz("us.steps.standardDeductionExplain", "Fixed deduction based on filing status.")
      ),
      makeStep(
        lz("us.steps.qbi", "Qualified Business Income deduction"),
        -qbi,
        lz("us.steps.qbiExplain", "Up to 20% of qualified business income, phased out at higher income."),
        { isSimplification: true }
      ),
      makeStep(
        lz("us.steps.taxableIncome", "Taxable income"),
        taxableIncome,
        lz("us.steps.taxableIncomeExplain", "The amount federal tax brackets are applied to."),
        { isSubtotal: true }
      )
    ];

    return {
      taxableIncome: taxableIncome,
      cashOutflows: healthInsuranceAnnual + retirementAnnual,
      extraSteps: extraSteps,
      taxableIncomeBeforeQBI: taxableIncomeBeforeQBI
    };
  },

  /**
   * @param {{taxableIncomeBeforeQBI: number}} deductionsResult
   * @param {Object} context
   * @returns {number}
   */
  regionalTax: function (deductionsResult, context) {
    return Math.max(0, deductionsResult.taxableIncomeBeforeQBI) * regionRate(context.region);
  },

  otherTaxes: function () {
    return [];
  },

  /**
   * Income tax only (federal marginal bracket + flat state rate), per the
   * documented scope of marginalTaxRate in engine/types.js.
   */
  marginalTaxRate: function (taxableIncome, context) {
    var bracket = findMarginalBracket(taxableIncome, US_CONFIG.federalBrackets[context.filingStatus]);
    return bracket.rate + regionRate(context.region);
  },

  nextBracket: function (taxableIncome, context) {
    var next = findNextBracket(taxableIncome, US_CONFIG.federalBrackets[context.filingStatus]);
    if (!next) return null;
    return { amountToNext: next.amountToNext, nextRate: next.nextRate + regionRate(context.region) };
  },

  quarterlyEstimatedTax: function (context, totalTax) {
    var perQuarter = totalTax / 4;
    var labels = [
      lz("us.quarterly.q1", "Q1 estimated payment"),
      lz("us.quarterly.q2", "Q2 estimated payment"),
      lz("us.quarterly.q3", "Q3 estimated payment"),
      lz("us.quarterly.q4", "Q4 estimated payment")
    ];
    return US_CONFIG.estimatedTaxDueDates.map(function (dueDate, i) {
      return { dueDate: dueDate, amount: perQuarter, label: labels[i] };
    });
  },

  /**
   * @param {import("../engine/types.js").CalcInput & import("../engine/types.js").CountryCalcExtras} input
   * @returns {import("../engine/types.js").CalcResult}
   */
  calculate: function (input) {
    return runStandardPipeline(this, input);
  }
};
