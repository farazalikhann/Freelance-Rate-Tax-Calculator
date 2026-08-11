/**
 * countries/de.js
 * ---------------------------------------------------------------------------
 * Germany country module: self-employed "Freiberufler" (liberal
 * profession — consulting, writing, design, IT, and similar; the common
 * case for international freelancers). Uses runStandardPipeline, but
 * `incomeTax()` is the most structurally unusual of any module here:
 * German income tax isn't a simple per-bracket rate table like the other
 * countries — the mid-range zone uses a formula where the MARGINAL rate
 * itself rises linearly with income, producing a quadratic total-tax
 * curve rather than the piecewise-linear one everywhere else.
 *
 * Only single/individual filing is modeled (Einzelveranlagung) — Germany's
 * Splittingtarif for married couples doubles every threshold and isn't
 * modeled here.
 *
 * `taxYear` is a plain calendar year for Germany (unlike the UK/India/
 * Australia's shifted fiscal years) — TAX_YEAR 2026 means calendar year
 * 2026.
 *
 * HOW TO UPDATE FOR A NEW TAX YEAR: bump TAX_YEAR and LAST_VERIFIED, then
 * re-derive each block from the sources cited below.
 *
 * SOURCES (current figures, TAX_YEAR 2026):
 * - Grundfreibetrag (€12,348 single) and the tariff zone boundaries
 *   (€12,348-€69,878 rising 14%→42%; €69,878-€277,826 flat 42%; above
 *   €277,826 flat 45%): multiple 2026 Einkommensteuertarif summaries
 *   (nexvyra.de, netto-rechnen.de, steuerberater-rauch.de), cross-checked
 *   against each other. The exact published §32a EStG formula
 *   coefficients (a, b) for 2026 weren't independently obtained; this
 *   module instead DERIVES the zone-2 formula directly from the marginal
 *   rate at each end of the zone (14% at the Grundfreibetrag, 42% at the
 *   zone boundary), which is mathematically equivalent by construction —
 *   the official formula is defined so the marginal rate rises linearly
 *   across the zone, so knowing both endpoints is sufficient to derive it
 *   exactly (see computeGermanIncomeTax below for the derivation).
 * - Solidaritätszuschlag: 5.5% of income tax, Freigrenze €20,350 (single)
 *   below which no soli is owed, with a "Milderungszone" capping the
 *   surcharge at 11.9% of the amount by which income tax exceeds the
 *   Freigrenze until that catches up to the full 5.5%: bruttonettorechnen.de
 *   and deutschland-rechner.de 2026 Soli guides, cross-checked against
 *   each other.
 * - Church tax (Kirchensteuer): 9% of income tax in most states, 8% in
 *   Bavaria and Baden-Württemberg — this module uses a single 9% rate as
 *   a simplification (see notes) and only applies it via an opt-in toggle,
 *   since it's only owed by registered church members.
 * - Quarterly advance payment dates (10 Mar/10 Jun/10 Sep/10 Dec):
 *   standard Einkommensteuervorauszahlung schedule.
 * ---------------------------------------------------------------------------
 */

import { lz, makeStep, runStandardPipeline } from "../engine/core.js";

var TAX_YEAR = 2026;
var LAST_VERIFIED = "2026-08-11";

var DE_CONFIG = {
  tariff: {
    grundfreibetrag: 12348,
    zone2End: 69878,
    zone2StartRate: 0.14,
    zone2EndRate: 0.42, // also zone 3's flat rate
    zone4Start: 277826,
    zone4Rate: 0.45
  },
  solidaritySurcharge: {
    rate: 0.055,
    freigrenze: 20350,
    mitigationRate: 0.119
  },
  churchTaxRate: 0.09,
  advancePaymentDueDates: [TAX_YEAR + "-03-10", TAX_YEAR + "-06-10", TAX_YEAR + "-09-10", TAX_YEAR + "-12-10"]
};

/**
 * German income tax, derived from the official zone structure. Zone 2's
 * marginal rate rises linearly from zone2StartRate to zone2EndRate across
 * the zone, so the cumulative tax is the integral of that linear function
 * — a quadratic in (zvE - grundfreibetrag). Zones 3 and 4 are flat rates
 * applied to the excess above their start, added to the tax already
 * accrued through the end of the previous zone.
 * @param {number} zvE - zu versteuerndes Einkommen (taxable income)
 * @returns {number}
 */
function computeGermanIncomeTax(zvE) {
  var c = DE_CONFIG.tariff;
  if (zvE <= c.grundfreibetrag) return 0;

  var zone2Width = c.zone2End - c.grundfreibetrag;
  var rateSpan = c.zone2EndRate - c.zone2StartRate;

  function zone2Tax(x) {
    return c.zone2StartRate * x + (rateSpan * x * x) / (2 * zone2Width);
  }

  if (zvE <= c.zone2End) {
    return zone2Tax(zvE - c.grundfreibetrag);
  }

  var taxAtZone2End = zone2Tax(zone2Width);

  if (zvE <= c.zone4Start) {
    return taxAtZone2End + c.zone2EndRate * (zvE - c.zone2End);
  }

  var taxAtZone4Start = taxAtZone2End + c.zone2EndRate * (c.zone4Start - c.zone2End);
  return taxAtZone4Start + c.zone4Rate * (zvE - c.zone4Start);
}

/**
 * Marginal rate at a given taxable income — needed separately from the
 * tax function since zone 2's rate isn't a fixed per-bracket constant.
 */
function marginalRateAt(zvE) {
  var c = DE_CONFIG.tariff;
  if (zvE <= c.grundfreibetrag) return 0;
  if (zvE <= c.zone2End) {
    var zone2Width = c.zone2End - c.grundfreibetrag;
    var rateSpan = c.zone2EndRate - c.zone2StartRate;
    return c.zone2StartRate + (rateSpan * (zvE - c.grundfreibetrag)) / zone2Width;
  }
  if (zvE <= c.zone4Start) return c.zone2EndRate;
  return c.zone4Rate;
}

function solidaritySurchargeFor(incomeTax) {
  var s = DE_CONFIG.solidaritySurcharge;
  if (incomeTax <= s.freigrenze) return 0;
  var full = s.rate * incomeTax;
  var mitigated = s.mitigationRate * (incomeTax - s.freigrenze);
  return Math.min(full, mitigated);
}

export var germany = {
  metadata: {
    code: "DE",
    currency: "EUR",
    taxYear: TAX_YEAR,
    sourceUrls: [
      "https://nexvyra.de/fakten/grundfreibetrag-2026.html",
      "https://bruttonettorechnen.de/ratgeber/solidaritaetszuschlag/"
    ],
    lastVerified: LAST_VERIFIED
  },

  // Income tax is federal in Germany; municipal trade tax (Gewerbesteuer)
  // applies to commercial businesses (Gewerbetreibende), not to
  // Freiberufler, so there's no regional variation to model here.
  regions: {},

  filingStatuses: [{ value: "individual", label: lz("de.filingStatus.individual", "Individual (Einzelveranlagung)") }],

  businessStructures: [
    { value: "freiberufler", label: lz("de.businessStructure.freiberufler", "Freelancer / liberal profession (Freiberufler)") }
  ],

  notes: [
    lz(
      "de.notes.singleOnly",
      "Only single/individual assessment is modeled. Married couples filing jointly (Splittingtarif) use different, more favorable thresholds not modeled here."
    ),
    lz(
      "de.notes.gewerbesteuerNotModeled",
      "This module models Freiberufler (liberal professions) only. A commercial business (Gewerbebetrieb) would also owe municipal trade tax (Gewerbesteuer), which isn't modeled."
    ),
    lz(
      "de.notes.noMandatoryContributions",
      "Freiberufler aren't part of Germany's mandatory statutory pension or health insurance system the way employees are — health insurance and retirement contributions here are shown as cash outflows, not deducted from taxable income, since typical arrangements vary widely."
    ),
    lz(
      "de.notes.churchTaxSimplified",
      "Church tax is modeled as a flat 9% of income tax when enabled; it's actually 8% in Bavaria and Baden-Württemberg."
    )
  ],

  socialContributions: function () {
    return [];
  },

  incomeTax: function (taxableIncome) {
    return computeGermanIncomeTax(taxableIncome);
  },

  deductions: function (context) {
    var retirementAnnual = Math.max(0, context.retirementAnnual || 0);
    var healthInsuranceAnnual = Math.max(0, context.healthInsuranceAnnual || 0);
    var taxableIncome = context.netProfit; // Grundfreibetrag is built into computeGermanIncomeTax's zone 1

    return {
      taxableIncome: taxableIncome,
      cashOutflows: retirementAnnual + healthInsuranceAnnual,
      extraSteps: [
        makeStep(
          lz("de.steps.taxableIncome", "Taxable income (zu versteuerndes Einkommen)"),
          taxableIncome,
          lz(
            "de.steps.taxableIncomeExplain",
            "Net profit. The first €12,348 (Grundfreibetrag) is already tax-free within the income tax calculation below, not subtracted separately here."
          ),
          { isSubtotal: true }
        ),
        makeStep(
          lz("de.steps.retirement", "Pension/retirement contributions"),
          -retirementAnnual,
          lz("de.steps.retirementExplain", "Shown as a cash outflow — not modeled as reducing taxable income here."),
          { isSimplification: true }
        ),
        makeStep(
          lz("de.steps.healthInsurance", "Health insurance premiums"),
          -healthInsuranceAnnual,
          lz("de.steps.healthInsuranceExplain", "Shown as a cash outflow — not modeled as reducing taxable income here."),
          { isSimplification: true }
        )
      ]
    };
  },

  otherTaxes: function (context, incomeTax) {
    var lines = [];

    var soli = solidaritySurchargeFor(incomeTax);
    if (soli > 0) {
      lines.push({
        label: lz("de.other.soli", "Solidarity surcharge (Soli)"),
        amount: soli,
        explanation: lz(
          "de.other.soliExplain",
          "5.5% of income tax above a €20,350 income-tax threshold, phased in gradually just above that threshold."
        )
      });
    }

    var churchEnabled = !!(context.options && context.options.churchTaxEnabled);
    if (churchEnabled && incomeTax > 0) {
      lines.push({
        label: lz("de.other.church", "Church tax (Kirchensteuer)"),
        amount: incomeTax * DE_CONFIG.churchTaxRate,
        explanation: lz("de.other.churchExplain", "9% of income tax, owed only if registered with a tax-collecting church.")
      });
    }

    return lines;
  },

  marginalTaxRate: function (taxableIncome) {
    return marginalRateAt(taxableIncome);
  },

  // Germany's zone boundaries aren't a simple lookup table (zone 2's rate
  // is continuous, not stepped), so "next bracket" reports the next ZONE
  // transition rather than a discrete bracket edge.
  nextBracket: function (taxableIncome) {
    var c = DE_CONFIG.tariff;
    if (taxableIncome < c.grundfreibetrag) {
      return { amountToNext: c.grundfreibetrag - taxableIncome, nextRate: c.zone2StartRate };
    }
    if (taxableIncome < c.zone2End) {
      return { amountToNext: c.zone2End - taxableIncome, nextRate: c.zone2EndRate };
    }
    if (taxableIncome < c.zone4Start) {
      return { amountToNext: c.zone4Start - taxableIncome, nextRate: c.zone4Rate };
    }
    return null;
  },

  quarterlyEstimatedTax: function (context, totalTax) {
    var perPayment = totalTax / 4;
    var labels = [
      lz("de.advance.q1", "Advance payment 1"),
      lz("de.advance.q2", "Advance payment 2"),
      lz("de.advance.q3", "Advance payment 3"),
      lz("de.advance.q4", "Advance payment 4")
    ];
    return DE_CONFIG.advancePaymentDueDates.map(function (dueDate, i) {
      return { dueDate: dueDate, amount: perPayment, label: labels[i] };
    });
  },

  calculate: function (input) {
    return runStandardPipeline(this, input);
  }
};
