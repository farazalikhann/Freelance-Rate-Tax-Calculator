/**
 * engine/types.js
 * ---------------------------------------------------------------------------
 * JSDoc-only type definitions for the tax engine. No runtime code. These are
 * the contracts every country module and every UI consumer is written
 * against — read this file first when adding a country or building a UI
 * screen.
 *
 * DESIGN NOTE ON PROVENANCE
 * A `CalcResult` returned to the UI is assembled from two different
 * authors:
 *   - Fields a country module's `calculate()` MUST set itself: grossRevenue,
 *     businessExpenses, netProfit, contributions, incomeTax, regionalTax,
 *     otherTaxes, totalTax, netTakeHome, effectiveTaxRate, marginalTaxRate,
 *     nextBracket, quarterlyEstimatedTax, warnings, steps.
 *   - Fields the ENGINE attaches after calling `calculate()`, because the
 *     country module never sees billing currency or FX at all (see the
 *     engine/currency boundary note below): converged, homeCurrency,
 *     billingCurrency, taxYear, lastVerified, hourlyRate, hours.
 * `engine/core.js`'s `runForward`/`solveReverseHourlyRate` are the only
 * places these two halves are merged, via `finalizeResult()`.
 *
 * DESIGN NOTE ON THE ENGINE / COUNTRY-MODULE / CURRENCY BOUNDARY
 * The engine converts billable hours -> gross receipts (billing currency),
 * converts billing currency -> home currency (plain FX rate only, NO spread
 * or fee netted out), and hands the country module TRUE gross receipts in
 * home currency. FX spread cost and payment-processing cost are computed by
 * the engine and passed in as named entries in `deductibleCosts`, alongside
 * itemised business expenses — each country module decides for itself
 * whether/how those specific entries reduce taxable profit (a presumptive
 * scheme like India's Section 44ADA must NOT subtract them from the taxable
 * base, since the eligibility threshold and presumptive profit are both
 * computed on gross receipts; a sole-proprietor scheme like the US's
 * ordinarily deducts them like any other business expense). This is why
 * `grossRevenue` in `CalcResult` is always the true, undiminished figure.
 *
 * DESIGN NOTE ON marginalTaxRate
 * `marginalTaxRate` is INCOME TAX ONLY (national + regional/state combined),
 * evaluated at the last unit of taxable income. It deliberately EXCLUDES
 * social contributions (US self-employment tax, UK National Insurance,
 * Canada CPP, etc.), because those are frequently capped or phase in/out
 * non-monotonically — e.g. US Social Security tax stops entirely above the
 * wage base, so blending it into "marginal rate" could make the rate
 * decrease as income rises, which is not what a freelancer deciding
 * whether to take one more project expects "marginal rate" to mean.
 * `nextBracket` uses the same income-tax-only scope for consistency.
 * `effectiveTaxRate`, by contrast, includes EVERYTHING (income tax +
 * regional tax + social contributions + other taxes) divided by gross
 * revenue, since an average/effective rate is well-defined regardless of
 * non-monotonicity.
 * ---------------------------------------------------------------------------
 */

/**
 * A UI string that can be localized. `key` is looked up in the active
 * locale's dictionary (see i18n/index.js); if missing, `fallback` (English,
 * already interpolated) is shown instead — so a missing translation key can
 * never render as raw key text or blank output.
 *
 * @typedef {Object} LocalizedText
 * @property {string} key - stable i18n key, e.g. "us.steps.seTax"
 * @property {string} fallback - default English text, already interpolated
 * @property {Object<string, string|number>} [params] - interpolation values for the localized template
 */

/**
 * @typedef {Object} ContributionLine
 * @property {LocalizedText} label
 * @property {number} amount
 * @property {LocalizedText} explanation
 */

/**
 * @typedef {Object} StepLine
 * @property {LocalizedText} label
 * @property {number} value
 * @property {LocalizedText} explanation
 * @property {boolean} [isSimplification] - true if this line is a modeling simplification the UI should flag
 * @property {boolean} [isSubtotal] - true if this line is a running subtotal (e.g. "Net business profit"), for UI emphasis
 */

/**
 * A single named cost that reduces cash in hand. Built by the engine from
 * itemised business expenses plus FX spread and payment processing costs.
 * Each country module decides which categories it treats as tax-deductible.
 *
 * @typedef {Object} DeductibleCost
 * @property {string} key - e.g. "software", "fxSpread", "paymentProcessing"
 * @property {"expense"|"fxSpread"|"paymentProcessing"} category
 * @property {number} amount - home currency
 */

/**
 * @typedef {Object} QuarterlyPayment
 * @property {string} dueDate - ISO date, e.g. "2026-04-15"
 * @property {number} amount - home currency
 * @property {LocalizedText} label
 */

/**
 * @typedef {Object} NextBracket
 * @property {number} amountToNext - additional taxable income (home currency) before crossing into the next income-tax bracket
 * @property {number} nextRate - combined national+regional income tax rate of the next bracket (decimal, e.g. 0.24)
 */

/**
 * @typedef {Object} HoursInput
 * @property {"weekly"|"total"} mode
 * @property {number} weeklyHours
 * @property {number} totalHoursDirect
 * @property {number} vacationWeeks
 * @property {number} publicHolidays - count of days
 * @property {number} sickDays
 * @property {number} nonBillablePercent - 0-100
 * @property {number} bufferPercent - 0-100
 */

/**
 * @typedef {Object} HoursDetail
 * @property {number} weeksWorked
 * @property {number} totalWorkingHours
 * @property {number} effectiveBillableHours
 */

/**
 * @typedef {Object} ExpensesInput
 * @property {number} software
 * @property {number} hardware
 * @property {number} insurance
 * @property {number} coworking
 * @property {number} marketing
 * @property {number} subcontractors
 * @property {number} education
 * @property {number} travel
 */

/**
 * @typedef {Object} CalcInput
 * @property {"reverse"|"forward"} mode
 * @property {number} targetTakeHome - home currency; used in reverse mode
 * @property {number} hourlyRate - billing currency; given in forward mode, solved for in reverse mode
 * @property {string} region - "" if the country has no sub-national tax variation
 * @property {string} filingStatus
 * @property {string} businessStructure - country-specific enum, e.g. "soleProprietor" | "presumptive44ADA"
 * @property {number} dependants
 * @property {HoursInput} hours
 * @property {ExpensesInput} expenses
 * @property {number} healthInsuranceAnnual - home currency
 * @property {number} retirementAnnual - home currency
 * @property {Object<string, any>} options - country-specific toggles, e.g. { qbiEnabled: true }
 */

/**
 * The extra fields the engine merges into CalcInput before calling a
 * country module's calculate(). Country modules receive `CalcInput &
 * CountryCalcExtras`, never raw billing-currency or FX data.
 *
 * @typedef {Object} CountryCalcExtras
 * @property {number} grossRevenue - TRUE gross receipts, home currency, NOT netted of FX spread/processing fees
 * @property {DeductibleCost[]} deductibleCosts
 * @property {HoursDetail} hoursDetail
 */

/**
 * The result shape every country module's calculate() must return. Every
 * amount is a plain number in the country's home currency.
 *
 * @typedef {Object} CalcResult
 * @property {number} grossRevenue
 * @property {number} businessExpenses
 * @property {number} netProfit
 * @property {ContributionLine[]} contributions
 * @property {number} incomeTax
 * @property {number} regionalTax
 * @property {ContributionLine[]} otherTaxes
 * @property {number} totalTax
 * @property {number} netTakeHome
 * @property {number} effectiveTaxRate
 * @property {number} marginalTaxRate - income tax only, see design note above
 * @property {NextBracket|null} nextBracket
 * @property {QuarterlyPayment[]|null} quarterlyEstimatedTax
 * @property {LocalizedText[]} warnings
 * @property {StepLine[]} steps
 */

/**
 * The result object actually handed to the UI: CalcResult plus the fields
 * the engine attaches (see provenance note above).
 *
 * @typedef {CalcResult & {
 *   converged: boolean,
 *   homeCurrency: string,
 *   billingCurrency: string,
 *   taxYear: number,
 *   lastVerified: string,
 *   hourlyRate: number,
 *   hours: HoursDetail
 * }} EngineResult
 */

/**
 * @typedef {Object} CountryMetadata
 * @property {string} code - e.g. "US"
 * @property {string} currency - ISO 4217 code, e.g. "USD"
 * @property {number} taxYear
 * @property {string[]} sourceUrls
 * @property {string} lastVerified - ISO date
 */

/**
 * The interface every country module must implement.
 *
 * @typedef {Object} CountryModule
 * @property {CountryMetadata} metadata
 * @property {Object<string, {name: LocalizedText, rate?: number}>} regions - {} if the country has no sub-national tax variation
 * @property {LocalizedText} [regionLabel] - UI label for the region selector, e.g. "State" or "Region"; defaults to "Region" if omitted
 * @property {{value: string, label: LocalizedText}[]} filingStatuses
 * @property {{value: string, label: LocalizedText}[]} businessStructures - country-specific structures/schemes, e.g. sole proprietor vs. India's presumptive Section 44ADA scheme. Always at least one entry, even if there's only one real option.
 * @property {LocalizedText[]} notes - surfaced as warnings in every result
 * @property {(netProfit: number, context: Object) => ContributionLine[]} socialContributions
 * @property {(taxableIncome: number, context: Object) => number} incomeTax
 * @property {(context: Object) => {taxableIncome: number, cashOutflows: number, extraSteps: StepLine[]}} deductions
 * @property {(input: CalcInput & CountryCalcExtras) => CalcResult} calculate
 * @property {(deductionsResult: Object, context: Object) => number} [regionalTax]
 * @property {(context: Object, incomeTax: number) => ContributionLine[]} [otherTaxes] - incomeTax is passed through for charges computed as a percentage of it (e.g. Germany's solidarity surcharge and church tax)
 * @property {(taxableIncome: number, context: Object) => number} [marginalTaxRate]
 * @property {(taxableIncome: number, context: Object) => NextBracket|null} [nextBracket]
 * @property {(context: Object, totalTax: number) => QuarterlyPayment[]|null} [quarterlyEstimatedTax]
 */

export {};
