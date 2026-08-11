# Freelance Rate & Tax Calculator

A client-side, multi-country freelance rate calculator. It answers two
questions:

1. **Reverse mode** (primary): "I want to take home $X per year — what
   hourly rate do I need to charge?"
2. **Forward mode**: "I charge $X per hour — what do I actually keep after
   taxes and contributions?"

No build step, no framework, no backend, no accounts. Everything runs in
the browser as native ES modules; nothing you enter is sent anywhere. The
tax engine is a **plugin system** — each country is a self-contained module
implementing a fixed interface, so adding a country never requires touching
the UI or any other country's code.

**Status**: all six build stages are complete — engine core, UI, all seven
country modules, the multi-currency layer, scenario tools, exports, and
per-country SEO content — and tested (175 assertions, `node run-tests.js`).
See Build order below for what shipped in each stage.

## Architecture

```
engine/
  types.js   — JSDoc contracts only: CalcInput, CalcResult, CountryModule, etc.
  core.js    — hours math, progressive-bracket helpers, the reverse-mode
               bisection solver, runStandardPipeline (optional shared
               helper), and the runtime result-shape validator.
currency/
  fx.js      — pure currency conversion math (convert, percentCost). Live
               rate fetching/caching/formatting is a later stage.
i18n/
  en.js      — English string dictionary (key -> template).
  index.js   — resolves a LocalizedText against the active locale, falling
               back to its bundled English text if the key is missing.
countries/
  us.js      — United States. All tax figures live in this file's config
               object, each with a source comment. More countries land here
               over time, one file each.
  uk.js      — United Kingdom. Uses runStandardPipeline.
  in.js      — India. Hand-written calculate() (presumptive taxation).
ui/
  app.js     — DOM orchestrator: reads the form, builds a CalcInput, calls
               the engine, hands the result to render.js. No tax math.
  render.js  — renders an EngineResult to DOM (headline, breakdown table,
               SVG waterfall, rate context, quarterly schedule, warnings,
               freshness badge). No tax math.
  url-state.js — encodes/decodes form fields as shareable URL query params.
tests/
  engine.test.js, countries/us.test.js, fixtures/, lib/
index.html, style.css
```

## The country module interface

Every country module exports the same shape (see `engine/types.js` for the
full JSDoc contract):

```js
export var us = {
  metadata,           // { code, currency, taxYear, sourceUrls, lastVerified }
  regions,            // { CA: { name: LocalizedText, rate }, ... } — {} if none
  filingStatuses,     // [{ value, label: LocalizedText }, ...]
  notes,              // LocalizedText[] — surfaced as warnings on every result
  socialContributions(netProfit, context),  // -> ContributionLine[]
  incomeTax(taxableIncome, context),        // -> number
  deductions(context),                      // -> { taxableIncome, cashOutflows, extraSteps }
  calculate(input),   // -> CalcResult — the ONLY function the engine calls
  // optional: regionalTax, otherTaxes, marginalTaxRate, nextBracket, quarterlyEstimatedTax
};
```

`calculate()` is the entire contract. The engine never calls the other
methods directly — they exist so `calculate()` doesn't have to duplicate
plumbing shared with other countries. A module can implement `calculate()`
by either:

- **Using `runStandardPipeline(this, input)`** (`engine/core.js`), which
  sequences `socialContributions` → `deductions` → `incomeTax` →
  `regionalTax` → `otherTaxes` and assembles the result + `steps[]`
  automatically — the right choice when a country's structure is "revenue
  minus costs minus contributions minus deductions, then progressive tax."
  The US module does this.
- **Writing `calculate()` entirely by hand**, for countries that don't fit
  that shape (a presumptive-taxation scheme, for example). The engine
  can't tell the difference from outside the module, and
  `tests/engine.test.js` proves it: a hand-written test fixture
  (`tests/fixtures/minimalCountry.js`) and the pipeline-based US module are
  both run through `runForward()` and asserted to return identical
  top-level result keys and both pass the shape validator.

## The engine / country-module / currency boundary

This is the part most likely to trip someone up, so it's enforced by
design rather than convention:

- **The engine** converts billable hours → gross receipts, converts
  billing-currency amounts → home-currency amounts (plain FX rate, no
  spread or fee netted out), and hands the country module the **true,
  undiminished gross receipts** in home currency. FX spread and payment
  processing fees are computed by the engine and passed to the country
  module as named entries in `deductibleCosts`, alongside itemised
  business expenses.
- **Why gross receipts stay undiminished**: some tax regimes (India's
  Section 44ADA presumptive scheme, GST/VAT registration thresholds
  elsewhere) test eligibility and compute taxable profit directly against
  gross receipts. Netting FX/processing costs out before that test would
  silently understate both. Each country module decides for itself whether
  a given `deductibleCosts` entry reduces taxable profit — a sole
  proprietor deducts it like any other business expense; a presumptive
  scheme doesn't, but still shows it as its own line so the user sees the
  money lost to FX/processors either way.
- **The country module** only ever sees home-currency plain numbers. It
  never touches billing currency, FX rates, or hours.
- **`marginalTaxRate`** is income tax only (national + regional combined),
  evaluated at the last unit of taxable income — it deliberately excludes
  social contributions (US self-employment tax, UK National Insurance,
  Canada CPP, etc.), which are often capped or non-monotonic and would
  make "marginal rate" misleading if blended in. `nextBracket` uses the
  same scope for consistency. `effectiveTaxRate` includes everything.
  This is documented in `engine/types.js` — read it before adding a second
  country, since it's easy to get subtly wrong.

## Internationalization

Every user-facing string a country module or the engine emits — step
labels, contribution labels, warnings — is a `LocalizedText`:
`{ key, fallback, params }`, never a raw string. `i18n/index.js` resolves
`key` against the active locale's dictionary and interpolates `params`
into it; if the key isn't found (a translation hasn't been added yet, or
never will be), it falls back to `fallback` (English, already
interpolated) rather than showing raw key text or nothing. Adding a
language later is: create `i18n/es.js` with the same key set, call
`registerLocale("es", es)`, and switch the active locale — no changes to
any country module or the engine.

## Reverse-mode solver

The tax pipeline is progressive and non-linear, so `solveReverseHourlyRate`
in `engine/core.js` can't solve for the hourly rate algebraically. It
brackets first, then bisects:

1. `lo = 0`.
2. Seed `hi` from the target take-home (a rough order-of-magnitude guess),
   then **double `hi`** until the computed take-home meets or exceeds the
   target, capped at a fixed number of doublings. This adapts to any
   currency/target combination rather than relying on a fixed upper bound
   that would silently fail for a high-value currency or a high target.
3. Bisect between `lo` and `hi` until net take-home is within one currency
   unit of the target, capped at a fixed iteration count.
4. If the target still isn't reachable after the doubling cap (e.g. zero
   billable hours), return `converged: false` plus a warning rather than
   hang or throw.

Round-trip consistency — feeding the solved rate back through forward mode
must reproduce the original target — is enforced by tests for every
scenario in `tests/countries/us.test.js`.

## Running the tests

```
node run-tests.js
```

(`package.json` sets `"type": "module"` purely so Node resolves ES imports
for the test run — there's still no bundler and no build step for the app
itself.)

`tests/engine.test.js` covers: hours math in both entry modes, progressive
bracket math, the reverse solver's bracket-then-bisect strategy on both a
reachable and a genuinely unreachable target, the runtime shape validator
on valid and broken results, and the pipeline-vs-hand-written contract
test described above.

`tests/countries/us.test.js` covers: zero income, low income below any
threshold, every 2026 federal bracket boundary, income above the Social
Security wage base, very high income triggering the Additional Medicare
surtax, a zero-regional-tax state, next-bracket/marginal-rate consistency,
quarterly estimated tax shape, and round-trip agreement across four
filing-status/region combinations.

Adding a country's tests later is: add `tests/countries/<code>.test.js`
exporting `run()`, and register it in `run-tests.js`'s `SUITES` array.

## Updating tax figures for a new year (per country)

Every tax number lives in that country's module, in a config object at the
top of the file, each figure with a source comment. For the US
(`countries/us.js`):

1. Bump `TAX_YEAR` and `LAST_VERIFIED`.
2. **Federal brackets + standard deduction**: IRS publishes these each
   autumn in a Revenue Procedure for the following tax year. Search "IRS
   Revenue Procedure inflation adjustments `<year>`" on irs.gov.
3. **Social Security wage base**: SSA announcement, usually October,
   https://www.ssa.gov/oact/cola/cbb.html.
4. **Additional Medicare Tax thresholds** ($200k/$250k): statutory (IRC
   §1401(b)(2)), not inflation-adjusted — leave alone unless the law
   changes.
5. **QBI phase-out thresholds**: same Revenue Procedure as step 2.
6. **State effective rates**: re-derive from Tax Foundation's annual state
   income tax map. These are simplified flat effective rates, not real
   state brackets — a deliberate, disclosed simplification.
7. **Quarterly due dates**: standard Form 1040-ES schedule; doesn't yet
   account for federal-holiday shifts.
8. Run `node run-tests.js` — the bracket-boundary and round-trip tests will
   catch most transcription errors automatically.

## Known simplifications

Every simplification below is also surfaced in the running app itself
(the `notes` array on each country module becomes `warnings` on every
result, and individual `steps[]` entries are flagged `isSimplification`
where relevant) — nothing here is hidden from the user.

- US state tax is one flat effective rate per state: no real state
  brackets, no local/city taxes, no state-specific QBI conformity.
- US QBI phase-out uses the SSTB-style full-phase-out treatment for every
  filer, not the wage/capital limitation that applies to non-service
  businesses.
- Health insurance premiums and retirement contributions are assumed fully
  deductible; real-world caps (SEP-IRA/Solo 401(k) limits, the health
  insurance deduction's net-profit ceiling) aren't enforced.
- Models a sole proprietorship only — not an S-corp, partnership, or (for
  India) every business structure a 44ADA-eligible professional might use.

This tool is for planning and pricing purposes only. It is not tax advice.
Consult a qualified tax professional for your actual situation.

## Build order

1. ✅ Tax engine core + United States module, tests passing.
2. ✅ UI with reverse and forward mode working for the US.
3. ✅ India and the United Kingdom added. Result: the plugin interface
   generalized in both directions without any change to `engine/core.js`.
   The UK (`countries/uk.js`) reuses `runStandardPipeline` as-is — its
   region selects an entirely different income tax band table rather than
   adding a second flat-rate layer, which the pipeline didn't need to know
   about (it just skips the `regionalTax` step when a module doesn't
   define one). India (`countries/in.js`) implements `calculate()` by hand
   — Section 44ADA's presumptive taxation, and the rebate/surcharge/cess
   layering, don't fit the shared shape at all. This is also where the
   gross-receipts boundary (`grossRevenue` always true and undiminished,
   FX/processing costs arriving as their own `deductibleCosts` entries)
   earns its keep: `tests/countries/in.test.js` has a dedicated test
   proving a 10% payment processing fee can't flip 44ADA eligibility.
4. ✅ Multi-currency layer. `currency/fx.js` fetches live rates from
   Frankfurter (no API key), caches them in localStorage for 24h, and
   degrades gracefully through fresh cache -> live fetch -> stale cache ->
   a bundled fallback snapshot if the network fails entirely — proven in
   practice, not just in theory: Frankfurter returned intermittent 520/522
   errors during testing, and the fallback path handled it silently. The
   UI has an independent billing-currency selector (home currency stays
   tied to the selected country — you can't choose to pay UK tax in USD),
   a manual rate override, and FX spread (default 2%) / payment processing
   fee inputs. Both now show as their own visible breakdown line items
   rather than being folded into an aggregate "business expenses" figure,
   which required a small additive change to `runStandardPipeline` and to
   the India module — see `splitDeductibleCosts` in `engine/core.js`.
5. ✅ Canada, Australia, Germany, and Generic/Other.
   - Canada only models Ontario, Quebec, British Columbia, and Alberta —
     the other six provinces and three territories were deliberately left
     out rather than guessed, per the project's accuracy standard. It also
     needed a structural accommodation: federal and provincial tax each
     apply their OWN Basic Personal Amount to a shared pre-BPA income
     figure, so `regionalTax()` recomputes provincial taxable income
     itself from `deductionsResult.incomeBeforeBPA` rather than reusing
     the single `taxableIncome` the pipeline threads through — and Quebec
     residents get a 16.5% federal abatement, handled inside `incomeTax()`.
   - Australia is federal-only (no state income tax, no mandatory
     self-employed contribution) — the simplest module so far.
   - Germany required an actual additive interface change:
     `otherTaxes(context, incomeTax)` now receives the computed income tax
     amount, because the solidarity surcharge and church tax are
     legitimately percentages of it, not of net profit. Its `incomeTax()`
     also isn't a bracket lookup at all — the mid-range zone has a
     *quadratic* formula (marginal rate itself rises linearly with
     income), derived directly from the zone's start/end rates rather than
     the officially published coefficients, and cross-checked for
     continuity across zone boundaries in `tests/countries/de.test.js`.
   - Generic/Other is the honest fallback: user-supplied effective tax
     rate and social contribution rate, applied flatly, nothing else. It
     also forced a small nullable-field accommodation —
     `taxYear`/`lastVerified` can now legitimately be `null`, since
     there's no real tax authority to verify user-entered numbers against,
     and inventing a fake verification date would be dishonest.
6. ✅ Scenario tools, exports, SEO content, and polish.
   - `ui/insights.js` — freelance-vs-salaried salary comparison and the
     sensitivity curve, both generic across every country module (neither
     needed country-specific code, which is itself a small proof the
     engine boundary holds for derived features too). The salary
     comparison is explicitly caveated in the UI: it approximates an
     employer covering half of any self-employment-style contribution,
     which is meaningful for the US/UK/Canada and much less so for
     Australia/Germany/India, where no such split exists.
   - `ui/scenarios.js` — save/load/remove up to 3 scenarios in
     localStorage, with a comparison table and one-click preset buttons
     ("raise rate 10%", "cut non-billable to 15%", "add 2 weeks vacation")
     that apply real input changes.
   - `ui/export.js` — CSV via a Blob download; PDF via the browser's
     native print-to-PDF (`window.print()` plus a dedicated `@media
     print` stylesheet), deliberately avoiding a PDF-generation library.
   - Six per-country SEO landing pages (`us-freelance-taxes.html` etc.),
     each 1000+ original words covering how tax works there, pricing
     guidance, common mistakes, and quarterly/advance-tax obligations,
     with unique meta tags, canonical URLs, hreflang links to each other,
     and FAQPage JSON-LD — linked from `index.html` and from each other,
     and each with a CTA into the calculator pre-set to that country via
     `index.html?country=XX`.
   - `sitemap.xml` and `robots.txt`.
   - Lighthouse (run for real via a headless Chromium instance, not
     estimated): the interactive calculator (`index.html`) scores
     94/100/100/100 (performance/accessibility/best-practices/SEO); the
     content-only landing pages score 100/100/100/100. The gap on
     `index.html`'s performance is cache/compression headers a real
     static host (Cloudflare Pages, Netlify, GitHub Pages) sets
     automatically and this project's throwaway dev server doesn't, plus
     intentionally unminified source — minifying would contradict the
     project's no-build-step, readable-source design.
