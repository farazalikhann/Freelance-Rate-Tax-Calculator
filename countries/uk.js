/**
 * countries/uk.js
 * ---------------------------------------------------------------------------
 * United Kingdom country module: sole trader filing a Self Assessment
 * return. Uses `runStandardPipeline` — UK's structure (revenue -> expenses
 * -> profit -> Class 4 NIC -> Personal Allowance -> progressive income tax,
 * with region selecting which band table applies) fits the shared pipeline
 * without modification, which is itself useful evidence for the plugin
 * interface: unlike the US, UK "region" changes which entire band table
 * income tax uses (Scotland sets its own bands) rather than adding a
 * second flat-rate layer on top — so this module implements `incomeTax()`
 * to branch on region and simply omits `regionalTax` entirely (it's
 * optional; `runStandardPipeline` skips that step when a module doesn't
 * define it).
 *
 * `taxYear` uses the convention "the calendar year the fiscal year starts
 * in" for consistency with the US module: 2026 here means the UK tax year
 * 2026/27 (6 April 2026 - 5 April 2027).
 *
 * HOW TO UPDATE FOR A NEW TAX YEAR: bump TAX_YEAR and LAST_VERIFIED, then
 * re-derive each block in UK_CONFIG from the sources cited on it.
 *
 * SOURCES (current figures, TAX_YEAR 2026 = UK tax year 2026/27):
 * - Personal Allowance (£12,570, frozen since 2022/23, due to remain until
 *   April 2031) and rest-of-UK income tax bands (basic 20% to £50,270,
 *   higher 40% to £125,140, additional 45% above): GOV.UK "Income Tax
 *   rates and Personal Allowances", cross-checked against the House of
 *   Commons Library's "Direct taxes: Rates and allowances for 2026/27".
 * - Personal Allowance taper (reduced £1 per £2 of adjusted net income
 *   above £100,000, reaching £0 at £125,140): GOV.UK, same page, long-
 *   standing rule unchanged since 2010/11.
 * - Scottish income tax bands (starter 19%, basic 20%, intermediate 21%,
 *   higher 42%, advanced 45%, top 48%): gov.scot "Scottish Income Tax
 *   2026 to 2027: technical factsheet". The Personal Allowance itself is
 *   set by Westminster and is the same across the UK.
 * - Class 2 NIC abolished as a mandatory charge from April 2024; profits
 *   above the Small Profits Threshold (£7,105) are treated as if Class 2
 *   were paid, at no cost, protecting State Pension entitlement. Class 4
 *   NIC: 6% between the Lower Profits Limit (£12,570) and Upper Profits
 *   Limit (£50,270), 2% above: GOV.UK National Insurance guidance, cross-
 *   checked against current accountancy-firm rate cards for 2026/27.
 * - Self Assessment payments on account (31 January / 31 July, each 50%
 *   of the prior year's liability): GOV.UK "Understand your Self
 *   Assessment tax bill". Simplified here — see notes below.
 * ---------------------------------------------------------------------------
 */

import { lz, makeStep, makeContribution, computeProgressiveTax, findMarginalBracket, findNextBracket, runStandardPipeline } from "../engine/core.js";

var TAX_YEAR = 2026;
var LAST_VERIFIED = "2026-08-11";

var UK_CONFIG = {
  personalAllowance: {
    amount: 12570,
    taperThreshold: 100000,
    taperFullyGoneAt: 125140 // allowance reaches 0 here (reduced £1 per £2 above taperThreshold)
  },
  classFourNic: {
    lowerProfitsLimit: 12570,
    upperProfitsLimit: 50270,
    mainRate: 0.06,
    upperRate: 0.02
  },
  // Bands measured on TAXABLE INCOME (i.e. profit already net of the
  // Personal Allowance), so the first band starts at 0, consistent with
  // how the US module expresses federal brackets.
  incomeTaxBands: {
    restOfUK: [
      { rate: 0.2, upTo: 37700 },
      { rate: 0.4, upTo: 112570 },
      { rate: 0.45, upTo: Infinity }
    ],
    scotland: [
      { rate: 0.19, upTo: 3967 },
      { rate: 0.2, upTo: 16956 },
      { rate: 0.21, upTo: 31092 },
      { rate: 0.42, upTo: 62430 },
      { rate: 0.45, upTo: 112570 },
      { rate: 0.48, upTo: Infinity }
    ]
  },
  regions: {
    restOfUK: { name: "England, Wales & Northern Ireland" },
    scotland: { name: "Scotland" }
  }
};

function personalAllowanceFor(adjustedNetIncome) {
  var pa = UK_CONFIG.personalAllowance;
  if (adjustedNetIncome <= pa.taperThreshold) return pa.amount;
  var reduction = Math.floor((adjustedNetIncome - pa.taperThreshold) / 2);
  return Math.max(0, pa.amount - reduction);
}

function bandsFor(region) {
  return UK_CONFIG.incomeTaxBands[region] || UK_CONFIG.incomeTaxBands.restOfUK;
}

export var uk = {
  metadata: {
    code: "UK",
    currency: "GBP",
    taxYear: TAX_YEAR,
    sourceUrls: [
      "https://www.gov.uk/income-tax-rates",
      "https://www.gov.scot/publications/scottish-income-tax-technical-factsheet/",
      "https://www.gov.uk/self-employed-national-insurance-rates",
      "https://www.gov.uk/understand-self-assessment-bill/payments-on-account"
    ],
    lastVerified: LAST_VERIFIED
  },

  regions: Object.keys(UK_CONFIG.regions).reduce(function (acc, code) {
    acc[code] = { name: lz("uk.region." + code, UK_CONFIG.regions[code].name) };
    return acc;
  }, {}),

  regionLabel: lz("uk.regionLabel", "Region"),

  filingStatuses: [{ value: "individual", label: lz("uk.filingStatus.individual", "Individual") }],

  businessStructures: [
    { value: "soleTrader", label: lz("uk.businessStructure.soleTrader", "Sole trader") }
  ],

  notes: [
    lz(
      "uk.notes.classTwoAbolished",
      "Class 2 National Insurance is no longer a mandatory charge (abolished from April 2024); profits above the Small Profits Threshold are treated as if it were paid, at no cost."
    ),
    lz(
      "uk.notes.healthInsuranceNotDeductible",
      "Private health insurance premiums are not a deductible business expense for a UK sole trader and are shown as a cash outflow only."
    ),
    lz(
      "uk.notes.pensionSimplified",
      "Pension contribution tax relief is modeled as fully deductible; the Annual Allowance (currently £60,000, tapered for high earners) is not enforced."
    ),
    lz(
      "uk.notes.paymentsOnAccountSimplified",
      "The quarterly schedule shown is a simplified two-payment 'payments on account' model (31 January and 31 July, each 50% of estimated liability); it doesn't model the balancing payment or first-year rules."
    ),
    lz(
      "uk.notes.notModeled",
      "Student Loan repayments, the High Income Child Benefit Charge, and the £1,000 trading allowance are not modeled."
    )
  ],

  /**
   * Class 4 National Insurance. Reserved (not devolved), so it's identical
   * regardless of region.
   */
  socialContributions: function (netProfit) {
    if (netProfit <= 0) return [];
    var nic = UK_CONFIG.classFourNic;
    if (netProfit <= nic.lowerProfitsLimit) return [];

    var lines = [];
    var mainBandTop = Math.min(netProfit, nic.upperProfitsLimit);
    var mainBandAmount = (mainBandTop - nic.lowerProfitsLimit) * nic.mainRate;
    lines.push(
      makeContribution(
        lz("uk.contrib.class4Main", "Class 4 National Insurance (6%)"),
        mainBandAmount,
        lz(
          "uk.contrib.class4MainExplain",
          "6% of profits between the Lower Profits Limit (£12,570) and Upper Profits Limit (£50,270)."
        )
      )
    );

    if (netProfit > nic.upperProfitsLimit) {
      var upperAmount = (netProfit - nic.upperProfitsLimit) * nic.upperRate;
      lines.push(
        makeContribution(
          lz("uk.contrib.class4Upper", "Class 4 National Insurance (2%)"),
          upperAmount,
          lz("uk.contrib.class4UpperExplain", "2% of profits above the Upper Profits Limit (£50,270), uncapped.")
        )
      );
    }

    return lines;
  },

  incomeTax: function (taxableIncome, context) {
    return computeProgressiveTax(taxableIncome, bandsFor(context.region));
  },

  deductions: function (context) {
    var retirementAnnual = Math.max(0, context.retirementAnnual || 0);
    var healthInsuranceAnnual = Math.max(0, context.healthInsuranceAnnual || 0);

    var adjustedNetIncome = Math.max(0, context.netProfit - retirementAnnual);
    var pa = personalAllowanceFor(adjustedNetIncome);
    var taxableIncome = Math.max(0, context.netProfit - retirementAnnual - pa);

    var extraSteps = [
      makeStep(
        lz("uk.steps.retirement", "Pension contributions (deductible)"),
        -retirementAnnual,
        lz("uk.steps.retirementExplain", "Personal pension contributions, relievable against income tax.")
      ),
      makeStep(
        lz("uk.steps.personalAllowance", "Personal Allowance"),
        -pa,
        lz(
          "uk.steps.personalAllowanceExplain",
          "£12,570, reduced £1 for every £2 of income above £100,000 (fully gone at £125,140)."
        ),
        { isSimplification: adjustedNetIncome > UK_CONFIG.personalAllowance.taperThreshold }
      ),
      makeStep(
        lz("uk.steps.taxableIncome", "Taxable income"),
        taxableIncome,
        lz("uk.steps.taxableIncomeExplain", "The amount income tax bands are applied to."),
        { isSubtotal: true }
      ),
      makeStep(
        lz("uk.steps.healthInsurance", "Health insurance premiums (not deductible)"),
        -healthInsuranceAnnual,
        lz(
          "uk.steps.healthInsuranceExplain",
          "Not an allowable business expense for a sole trader — shown here as a cash outflow only."
        ),
        { isSimplification: true }
      )
    ];

    return {
      taxableIncome: taxableIncome,
      cashOutflows: retirementAnnual + healthInsuranceAnnual,
      extraSteps: extraSteps
    };
  },

  otherTaxes: function () {
    return [];
  },

  marginalTaxRate: function (taxableIncome, context) {
    return findMarginalBracket(taxableIncome, bandsFor(context.region)).rate;
  },

  nextBracket: function (taxableIncome, context) {
    return findNextBracket(taxableIncome, bandsFor(context.region));
  },

  quarterlyEstimatedTax: function (context, totalTax) {
    // Tax year TAX_YEAR/TAX_YEAR+1 runs 6 Apr TAX_YEAR - 5 Apr TAX_YEAR+1,
    // so both payments on account fall in the following calendar year.
    var half = totalTax / 2;
    var nextYear = TAX_YEAR + 1;
    return [
      {
        dueDate: nextYear + "-01-31",
        amount: half,
        label: lz("uk.payments.first", "First payment on account")
      },
      {
        dueDate: nextYear + "-07-31",
        amount: half,
        label: lz("uk.payments.second", "Second payment on account")
      }
    ];
  },

  calculate: function (input) {
    return runStandardPipeline(this, input);
  }
};
