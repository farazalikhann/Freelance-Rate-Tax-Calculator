/**
 * countries/ca.js
 * ---------------------------------------------------------------------------
 * Canada country module: self-employed sole proprietor filing a T1 return.
 * Uses runStandardPipeline. Only four provinces are modeled — Ontario,
 * Quebec, British Columbia, and Alberta — chosen because they're the ones
 * this file has fully verified 2026 figures for, covering the large
 * majority of Canada's population. The other six provinces and three
 * territories are deliberately NOT included: per the project's accuracy
 * standard, an unverified guessed bracket table is worse than no coverage
 * at all. Add them once verified, following the same pattern.
 *
 * Two structural quirks make this a useful test of the plugin interface:
 * federal and provincial tax each apply their OWN Basic Personal Amount to
 * a shared pre-BPA income figure (so "taxable income" isn't a single
 * number that both incomeTax() and regionalTax() can just reuse — see
 * `incomeBeforeBPA` below), and Quebec residents get a 16.5% abatement on
 * FEDERAL tax (since Quebec runs its own parallel system), which is why
 * incomeTax() branches on region even though this module's income tax is
 * nominally "the federal calculation."
 *
 * `taxYear` uses the same "calendar year the fiscal year starts in"
 * convention as the other modules: 2026 here means the 2026 tax year
 * (filed in spring 2027).
 *
 * HOW TO UPDATE FOR A NEW TAX YEAR: bump TAX_YEAR and LAST_VERIFIED, then
 * re-derive each block from the sources cited below. CRA publishes
 * federal figures every November/December for the following year;
 * provinces publish their own on their own schedules.
 *
 * SOURCES (current figures, TAX_YEAR 2026):
 * - Federal brackets (14%/20.5%/26%/29%/33%) and Basic Personal Amount
 *   ($16,452, phasing down to $14,829 between $181,440 and $258,482 net
 *   income): CRA 2026 indexation figures, cross-checked against multiple
 *   2026 tax-bracket summaries (TaxTips.ca, Wealthsimple, Manulife).
 * - CPP: 11.90% self-employed rate on pensionable earnings between the
 *   $3,500 basic exemption and the $74,600 Year's Maximum Pensionable
 *   Earnings (max contribution $8,460.90); CPP2: 8.00% self-employed rate
 *   between $74,600 and the $85,000 additional ceiling (max $832.00):
 *   CRA/CPBC 2026 CPP contribution announcements.
 * - Half of CPP+CPP2 is modeled as deductible from net income — a
 *   simplification of the real mechanism, which splits self-employed CPP
 *   into a deduction for the "employer-equivalent" half and a separate
 *   non-refundable tax credit for the "employee-equivalent" half; the
 *   credit isn't modeled (see notes).
 * - Ontario: 5.05%/9.15%/11.16%/12.16%/13.16% brackets, BPA $12,989.
 *   Ontario's surtax (an additional charge on Ontario tax payable above
 *   certain thresholds) is NOT modeled (see notes).
 * - Quebec: 14%/19%/24%/25.75% brackets, BPA $18,952, plus the 16.5%
 *   federal abatement for Quebec residents. QPP/QPIP (Quebec's own
 *   pension/parental-insurance plans, which differ slightly from CPP) are
 *   NOT modeled — CPP rates are used as an approximation (see notes).
 * - British Columbia: 5.6%/7.7%/10.5%/12.29%/14.7%/16.8%/20.5% brackets,
 *   BPA $13,216.
 * - Alberta: 8%/10%/12%/13%/14%/15% brackets, BPA $22,769.
 * - All provincial figures cross-checked against TaxTips.ca and
 *   Wealthsimple's 2026 provincial tax bracket pages.
 * - Quarterly tax installment due dates (15 Mar/Jun/Sep/Dec): standard CRA
 *   schedule for individuals required to pay by installments.
 * ---------------------------------------------------------------------------
 */

import {
  lz,
  makeStep,
  makeContribution,
  computeProgressiveTax,
  findMarginalBracket,
  runStandardPipeline
} from "../engine/core.js";

var TAX_YEAR = 2026;
var LAST_VERIFIED = "2026-08-11";

var CA_CONFIG = {
  cpp: {
    basicExemption: 3500,
    ympe: 74600,
    rate: 0.119,
    yampe: 85000,
    rate2: 0.08
  },
  federalBrackets: [
    { rate: 0.14, upTo: 58523 },
    { rate: 0.205, upTo: 117045 },
    { rate: 0.26, upTo: 181440 },
    { rate: 0.29, upTo: 258482 },
    { rate: 0.33, upTo: Infinity }
  ],
  federalBPA: { max: 16452, min: 14829, phaseOutStart: 181440, phaseOutEnd: 258482 },
  quebecAbatementRate: 0.165,
  provinces: {
    ON: {
      name: "Ontario",
      bpa: 12989,
      brackets: [
        { rate: 0.0505, upTo: 51446 },
        { rate: 0.0915, upTo: 102894 },
        { rate: 0.1116, upTo: 150000 },
        { rate: 0.1216, upTo: 220000 },
        { rate: 0.1316, upTo: Infinity }
      ]
    },
    QC: {
      name: "Quebec",
      bpa: 18952,
      brackets: [
        { rate: 0.14, upTo: 54345 },
        { rate: 0.19, upTo: 108680 },
        { rate: 0.24, upTo: 132245 },
        { rate: 0.2575, upTo: Infinity }
      ]
    },
    BC: {
      name: "British Columbia",
      bpa: 13216,
      brackets: [
        { rate: 0.056, upTo: 50363 },
        { rate: 0.077, upTo: 100728 },
        { rate: 0.105, upTo: 115648 },
        { rate: 0.1229, upTo: 140430 },
        { rate: 0.147, upTo: 190405 },
        { rate: 0.168, upTo: 265545 },
        { rate: 0.205, upTo: Infinity }
      ]
    },
    AB: {
      name: "Alberta",
      bpa: 22769,
      brackets: [
        { rate: 0.08, upTo: 61200 },
        { rate: 0.1, upTo: 154259 },
        { rate: 0.12, upTo: 185111 },
        { rate: 0.13, upTo: 246813 },
        { rate: 0.14, upTo: 370220 },
        { rate: 0.15, upTo: Infinity }
      ]
    }
  },
  installmentDueDates: [TAX_YEAR + "-03-15", TAX_YEAR + "-06-15", TAX_YEAR + "-09-15", TAX_YEAR + "-12-15"]
};

function federalBPAFor(netIncome) {
  var bpa = CA_CONFIG.federalBPA;
  if (netIncome <= bpa.phaseOutStart) return bpa.max;
  if (netIncome >= bpa.phaseOutEnd) return bpa.min;
  var fraction = (netIncome - bpa.phaseOutStart) / (bpa.phaseOutEnd - bpa.phaseOutStart);
  return bpa.max - fraction * (bpa.max - bpa.min);
}

function incomeBeforeBPAFrom(context) {
  var halfCpp = (context.contributionsTotal || 0) / 2;
  return Math.max(0, context.netProfit - halfCpp);
}

export var canada = {
  metadata: {
    code: "CA",
    currency: "CAD",
    taxYear: TAX_YEAR,
    sourceUrls: [
      "https://www.canada.ca/en/revenue-agency/services/tax/individuals/tax-rates-brackets/current-year.html",
      "https://www.canada.ca/en/services/benefits/publicpensions/cpp/contributions.html",
      "https://www.taxtips.ca/taxrates/canada.htm"
    ],
    lastVerified: LAST_VERIFIED
  },

  regions: Object.keys(CA_CONFIG.provinces).reduce(function (acc, code) {
    acc[code] = { name: lz("ca.region." + code, CA_CONFIG.provinces[code].name) };
    return acc;
  }, {}),

  regionLabel: lz("ca.regionLabel", "Province"),

  filingStatuses: [{ value: "individual", label: lz("ca.filingStatus.individual", "Individual") }],

  businessStructures: [
    { value: "soleProprietor", label: lz("ca.businessStructure.soleProprietor", "Sole proprietor") }
  ],

  notes: [
    lz(
      "ca.notes.fourProvincesOnly",
      "Only Ontario, Quebec, British Columbia, and Alberta are modeled. Other provinces and territories aren't yet supported — use Generic/Other for those in the meantime."
    ),
    lz(
      "ca.notes.halfCppSimplified",
      "Half of CPP/CPP2 is modeled as a deduction from net income. In reality this splits into a deduction for one half and a separate non-refundable tax credit for the other half; the credit isn't modeled, so tax owing may be slightly overstated."
    ),
    lz(
      "ca.notes.ontarioSurtaxNotModeled",
      "Ontario's surtax (an extra charge on Ontario tax payable above certain thresholds) is not modeled."
    ),
    lz(
      "ca.notes.qppNotModeled",
      "Quebec residents actually pay QPP and QPIP, not CPP — this calculator approximates using CPP rates, which are close but not identical."
    ),
    lz(
      "ca.notes.eiVoluntary",
      "Employment Insurance is optional for the self-employed and is not included here."
    )
  ],

  socialContributions: function (netProfit) {
    if (netProfit <= 0) return [];
    var cpp = CA_CONFIG.cpp;
    var lines = [];

    var pensionable = Math.max(0, Math.min(netProfit, cpp.ympe) - cpp.basicExemption);
    if (pensionable > 0) {
      lines.push(
        makeContribution(
          lz("ca.contrib.cpp", "CPP (11.90%)"),
          pensionable * cpp.rate,
          lz(
            "ca.contrib.cppExplain",
            "Self-employed Canada Pension Plan contributions on earnings between the ${exemption} basic exemption and the ${ympe} earnings ceiling.",
            { exemption: cpp.basicExemption.toLocaleString("en-CA"), ympe: cpp.ympe.toLocaleString("en-CA") }
          )
        )
      );
    }

    if (netProfit > cpp.ympe) {
      var cpp2Base = Math.min(netProfit, cpp.yampe) - cpp.ympe;
      if (cpp2Base > 0) {
        lines.push(
          makeContribution(
            lz("ca.contrib.cpp2", "CPP2 (8.00%)"),
            cpp2Base * cpp.rate2,
            lz(
              "ca.contrib.cpp2Explain",
              "Second additional CPP contribution on earnings between ${ympe} and ${yampe}.",
              { ympe: cpp.ympe.toLocaleString("en-CA"), yampe: cpp.yampe.toLocaleString("en-CA") }
            )
          )
        );
      }
    }

    return lines;
  },

  incomeTax: function (taxableIncome, context) {
    var federal = computeProgressiveTax(taxableIncome, CA_CONFIG.federalBrackets);
    if (context.region === "QC") {
      federal = federal * (1 - CA_CONFIG.quebecAbatementRate);
    }
    return federal;
  },

  deductions: function (context) {
    var incomeBeforeBPA = incomeBeforeBPAFrom(context);
    var federalBPA = federalBPAFor(incomeBeforeBPA);
    var taxableIncome = Math.max(0, incomeBeforeBPA - federalBPA);
    var healthInsuranceAnnual = Math.max(0, context.healthInsuranceAnnual || 0);
    var retirementAnnual = Math.max(0, context.retirementAnnual || 0);

    return {
      taxableIncome: taxableIncome,
      cashOutflows: healthInsuranceAnnual + retirementAnnual,
      incomeBeforeBPA: incomeBeforeBPA,
      extraSteps: [
        makeStep(
          lz("ca.steps.halfCpp", "Half of CPP/CPP2 (deductible)"),
          -((context.contributionsTotal || 0) / 2),
          lz("ca.steps.halfCppExplain", "Approximates the deductible portion of self-employed CPP contributions.")
        ),
        makeStep(
          lz("ca.steps.federalBpa", "Federal Basic Personal Amount"),
          -federalBPA,
          lz("ca.steps.federalBpaExplain", "Reduced for net income above $181,440, reaching a floor of $14,829 at $258,482."),
          { isSimplification: incomeBeforeBPA > CA_CONFIG.federalBPA.phaseOutStart }
        ),
        makeStep(
          lz("ca.steps.taxableIncome", "Federal taxable income"),
          taxableIncome,
          lz("ca.steps.taxableIncomeExplain", "The amount federal tax brackets are applied to."),
          { isSubtotal: true }
        ),
        makeStep(
          lz("ca.steps.healthInsurance", "Health insurance premiums"),
          -healthInsuranceAnnual,
          lz("ca.steps.healthInsuranceExplain", "Private health/dental coverage — Canada's public system covers hospital and physician care, but not everything.")
        ),
        makeStep(
          lz("ca.steps.retirement", "Retirement (RRSP) contributions"),
          -retirementAnnual,
          lz("ca.steps.retirementExplain", "Registered Retirement Savings Plan contributions, deductible against income for tax purposes but not modeled as reducing this figure directly — shown here as a cash outflow.")
        )
      ]
    };
  },

  regionalTax: function (deductionsResult, context) {
    var province = CA_CONFIG.provinces[context.region];
    if (!province) return 0;
    var provincialTaxable = Math.max(0, deductionsResult.incomeBeforeBPA - province.bpa);
    return computeProgressiveTax(provincialTaxable, province.brackets);
  },

  otherTaxes: function () {
    return [];
  },

  marginalTaxRate: function (taxableIncome, context) {
    var federalRate = findMarginalBracket(taxableIncome, CA_CONFIG.federalBrackets).rate;
    var province = CA_CONFIG.provinces[context.region];
    if (!province) return federalRate;
    var incomeBeforeBPA = incomeBeforeBPAFrom(context);
    var provincialTaxable = Math.max(0, incomeBeforeBPA - province.bpa);
    var provincialRate = findMarginalBracket(provincialTaxable, province.brackets).rate;
    return federalRate + provincialRate;
  },

  // Federal and provincial brackets don't align, so "next bracket" reports
  // the federal transition only — a disclosed simplification.
  nextBracket: function (taxableIncome) {
    var brackets = CA_CONFIG.federalBrackets;
    var idx = -1;
    for (var i = 0; i < brackets.length; i++) {
      if (taxableIncome <= brackets[i].upTo) {
        idx = i;
        break;
      }
    }
    if (idx === -1 || idx >= brackets.length - 1) return null;
    return { amountToNext: brackets[idx].upTo - taxableIncome, nextRate: brackets[idx + 1].rate };
  },

  quarterlyEstimatedTax: function (context, totalTax) {
    var perInstallment = totalTax / 4;
    var labels = [
      lz("ca.installment.q1", "Installment 1"),
      lz("ca.installment.q2", "Installment 2"),
      lz("ca.installment.q3", "Installment 3"),
      lz("ca.installment.q4", "Installment 4")
    ];
    return CA_CONFIG.installmentDueDates.map(function (dueDate, i) {
      return { dueDate: dueDate, amount: perInstallment, label: labels[i] };
    });
  },

  calculate: function (input) {
    return runStandardPipeline(this, input);
  }
};
