/**
 * tests/currency.test.js
 * ---------------------------------------------------------------------------
 * Tests for currency/fx.js and the engine's currency boundary. The most
 * important test here is the one the original spec calls out explicitly:
 * confirming FX conversion does not distort the underlying tax
 * calculation — billing in a different currency than home currency must
 * produce exactly the same result as billing directly in home currency at
 * the equivalent rate, since the country module never sees billing
 * currency or FX at all.
 *
 * `getRatesTable()` hits the network when possible; since test-runner
 * network access can't be assumed, these tests assert it always resolves
 * to a sane table (never throws, never returns nonsense) rather than
 * asserting a specific source ("live" vs "fallback"), which would make the
 * suite flaky depending on network availability in the sandbox it runs in.
 * ---------------------------------------------------------------------------
 */

import { createReporter } from "./lib/assert.js";
import { baseInput, identityFx } from "./lib/fixtures.js";
import { runForward } from "../engine/core.js";
import { us } from "../countries/us.js";
import { convert, percentCost, getRatesTable, rateFromTable, SUPPORTED_CURRENCIES } from "../currency/fx.js";

export async function run() {
  var t = createReporter("currency");

  // -- pure math --------------------------------------------------------
  (function () {
    t.approx("convert: multiplies by rate", convert(100, 1.5), 150);
    t.approx("convert: rate of 1 is a no-op", convert(250, 1), 250);
    t.approx("percentCost: 2% of 1000 is 20", percentCost(1000, 2), 20);
    t.approx("percentCost: 0% is 0", percentCost(1000, 0), 0);
  })();

  // -- SUPPORTED_CURRENCIES shape -----------------------------------------
  (function () {
    t.ok("SUPPORTED_CURRENCIES includes USD, GBP, and INR", ["USD", "GBP", "INR"].every(function (code) {
      return SUPPORTED_CURRENCIES.some(function (c) { return c.code === code; });
    }));
    t.ok("every supported currency has a code, name, and symbol", SUPPORTED_CURRENCIES.every(function (c) {
      return typeof c.code === "string" && typeof c.name === "string" && typeof c.symbol === "string";
    }));
  })();

  // -- getRatesTable always resolves to something usable --------------------
  await (async function () {
    var table = null;
    var error = null;
    try {
      table = await getRatesTable("USD");
    } catch (e) {
      error = e;
    }

    t.ok("getRatesTable never rejects (network failures degrade to fallback)", error === null, error && error.message);
    t.ok(
      "getRatesTable returns a recognized source",
      table && ["cache", "live", "stale-cache", "fallback"].indexOf(table.source) !== -1
    );
    t.ok("resolved table has a positive INR rate in a sane range", table && table.rates.INR > 50 && table.rates.INR < 200);
    t.ok("resolved table has a positive GBP rate in a sane range", table && table.rates.GBP > 0.4 && table.rates.GBP < 1.2);
    t.approx("rateFromTable reads a known currency from the table", rateFromTable(table.rates, "USD"), 1, 0.01);
    t.ok("rateFromTable returns null for an unsupported code", rateFromTable(table.rates, "ZZZ") === null);
  })();

  // -- cross-currency: FX conversion must not distort the tax calculation ---
  (function () {
    var input = baseInput({
      filingStatus: "single",
      region: "TX",
      hourlyRate: 100,
      hours: { mode: "total", totalHoursDirect: 1800 }
    });

    var billedInForeignCurrency = runForward(
      us,
      input,
      { homeCurrency: "USD", billingCurrency: "EUR", fxRate: 1.09, fxSpreadPercent: 0, paymentProcessingFeePercent: 0 }
    );

    var equivalentDirectUSD = runForward(
      us,
      Object.assign({}, input, { hourlyRate: 100 * 1.09 }),
      identityFx({ homeCurrency: "USD", billingCurrency: "USD" })
    );

    t.approx(
      "billing in EUR at rate 1.09 produces the same gross revenue as billing the converted amount directly in USD",
      billedInForeignCurrency.grossRevenue,
      equivalentDirectUSD.grossRevenue,
      0.01
    );
    t.approx(
      "cross-currency billing does not distort net take-home",
      billedInForeignCurrency.netTakeHome,
      equivalentDirectUSD.netTakeHome,
      0.01
    );
    t.approx(
      "cross-currency billing does not distort total tax",
      billedInForeignCurrency.totalTax,
      equivalentDirectUSD.totalTax,
      0.01
    );
  })();

  // -- FX spread and processing fee show as their own visible line items ----
  (function () {
    var input = baseInput({
      filingStatus: "single",
      region: "TX",
      hourlyRate: 100,
      hours: { mode: "total", totalHoursDirect: 2000 }
    });
    var result = runForward(us, input, {
      homeCurrency: "USD",
      billingCurrency: "EUR",
      fxRate: 1.09,
      fxSpreadPercent: 2,
      paymentProcessingFeePercent: 3
    });

    var fxStep = result.steps.filter(function (s) { return s.label.key === "engine.steps.fxSpread"; })[0];
    var feeStep = result.steps.filter(function (s) { return s.label.key === "engine.steps.paymentProcessing"; })[0];

    t.ok("FX spread appears as its own step when billing/home currencies differ", !!fxStep);
    t.ok("payment processing fee appears as its own step", !!feeStep);
    t.ok("FX spread step value is negative (a cost)", fxStep && fxStep.value < 0);

    var sameCurrencyResult = runForward(us, input, identityFx({ homeCurrency: "USD", billingCurrency: "USD" }));
    var fxStepSameCurrency = sameCurrencyResult.steps.filter(function (s) { return s.label.key === "engine.steps.fxSpread"; })[0];
    t.ok("no FX spread cost when billing and home currency are the same", !fxStepSameCurrency);
  })();

  return t.counts();
}
