/**
 * currency/fx.js
 * ---------------------------------------------------------------------------
 * Currency conversion: pure math (`convert`, `percentCost`, used by
 * engine/core.js since stage 1) plus, from this stage on, live exchange
 * rate fetching with localStorage caching and a bundled fallback table.
 *
 * A failed fetch must never break the calculator: `getRatesTable()` always
 * resolves to *something* usable — fresh cache, then a live fetch (which
 * refreshes the cache), then a stale cache if the network fails, then the
 * bundled fallback snapshot as a last resort. It never rejects.
 *
 * Source: Frankfurter (https://frankfurter.dev), a free, no-API-key
 * exchange rate API backed by the European Central Bank's reference rates.
 * Endpoint: GET https://api.frankfurter.dev/v1/latest?from=<BASE> returns
 * every available quote currency per 1 unit of <BASE> in one call, so
 * switching billing currency for the same home currency doesn't require a
 * second network request — only the table lookup changes.
 * ---------------------------------------------------------------------------
 */

/**
 * Converts an amount from one currency to another using a plain rate
 * (no spread, no fees — those are modeled as explicit deductible costs by
 * the engine, never silently baked into the conversion itself).
 *
 * @param {number} amount
 * @param {number} rate - units of target currency per 1 unit of source currency
 * @returns {number}
 */
export function convert(amount, rate) {
  return amount * rate;
}

/**
 * Computes a cost as a percentage of an amount. Percentages throughout this
 * app are whole numbers (25 means 25%), not decimals.
 *
 * @param {number} amount
 * @param {number} percent - whole-number percent, e.g. 2 for 2%
 * @returns {number}
 */
export function percentCost(amount, percent) {
  if (!percent) return 0;
  return amount * (percent / 100);
}

/**
 * Currencies offered in the billing-currency selector. Home currency is
 * never freely selected — it's implied by the chosen country/tax module.
 */
export var SUPPORTED_CURRENCIES = [
  { code: "USD", name: "US Dollar", symbol: "$" },
  { code: "EUR", name: "Euro", symbol: "€" },
  { code: "GBP", name: "British Pound", symbol: "£" },
  { code: "INR", name: "Indian Rupee", symbol: "₹" },
  { code: "CAD", name: "Canadian Dollar", symbol: "CA$" },
  { code: "AUD", name: "Australian Dollar", symbol: "A$" },
  { code: "JPY", name: "Japanese Yen", symbol: "¥" },
  { code: "CHF", name: "Swiss Franc", symbol: "CHF" },
  { code: "SGD", name: "Singapore Dollar", symbol: "S$" },
  { code: "AED", name: "UAE Dirham", symbol: "AED" },
  { code: "NZD", name: "New Zealand Dollar", symbol: "NZ$" },
  { code: "ZAR", name: "South African Rand", symbol: "R" },
  { code: "BRL", name: "Brazilian Real", symbol: "R$" },
  { code: "MXN", name: "Mexican Peso", symbol: "MX$" },
  { code: "HKD", name: "Hong Kong Dollar", symbol: "HK$" },
  { code: "SEK", name: "Swedish Krona", symbol: "kr" },
  { code: "NOK", name: "Norwegian Krone", symbol: "kr" },
  { code: "PLN", name: "Polish Zloty", symbol: "zł" },
  { code: "ILS", name: "Israeli Shekel", symbol: "₪" },
  { code: "PHP", name: "Philippine Peso", symbol: "₱" }
];

/**
 * Bundled fallback rates (per 1 USD), used only when there's no fresh or
 * stale cache AND a live fetch fails — e.g. first-ever offline load. This
 * is a manually-sampled snapshot, not live data; it will drift over time,
 * which is fine for a last-resort fallback but not a substitute for the
 * live/cache path. Refresh periodically by re-sampling
 * https://api.frankfurter.dev/v1/latest?from=USD.
 * Snapshot date: 2026-08-10.
 */
var FALLBACK_SNAPSHOT_DATE = "2026-08-10";
var FALLBACK_RATES_BASE_USD = {
  USD: 1,
  AUD: 1.4158,
  BRL: 5.0856,
  CAD: 1.394,
  CHF: 0.80831,
  CNY: 6.7444,
  CZK: 20.988,
  DKK: 6.4698,
  EUR: 0.86543,
  GBP: 0.7405,
  HKD: 7.8453,
  HUF: 314.71,
  IDR: 17760,
  ILS: 3.0005,
  INR: 95.3,
  ISK: 123.06,
  JPY: 158.64,
  KRW: 1416.62,
  MXN: 17.1512,
  MYR: 4.0905,
  NOK: 9.5076,
  NZD: 1.6974,
  PHP: 60.75,
  PLN: 3.7207,
  RON: 4.5377,
  SEK: 9.4898,
  SGD: 1.2795,
  THB: 33.013,
  TRY: 47.695,
  ZAR: 16.1772
};

var CACHE_KEY_PREFIX = "fxRatesCache:v1:";
var CACHE_TTL_MS = 24 * 60 * 60 * 1000;
var FETCH_TIMEOUT_MS = 6000;
var API_BASE_URL = "https://api.frankfurter.dev/v1/latest";

function hasLocalStorage() {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch (e) {
    return false;
  }
}

function readCache(base) {
  if (!hasLocalStorage()) return null;
  try {
    var raw = window.localStorage.getItem(CACHE_KEY_PREFIX + base);
    if (!raw) return null;
    var parsed = JSON.parse(raw);
    if (!parsed || !parsed.rates || !parsed.fetchedAt) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

function writeCache(base, rates, fetchedAt) {
  if (!hasLocalStorage()) return;
  try {
    window.localStorage.setItem(CACHE_KEY_PREFIX + base, JSON.stringify({ rates: rates, fetchedAt: fetchedAt }));
  } catch (e) {
    // Quota exceeded or privacy-mode storage errors are non-fatal — the
    // app just re-fetches next time instead of caching.
  }
}

function isFresh(fetchedAtIso) {
  return Date.now() - new Date(fetchedAtIso).getTime() < CACHE_TTL_MS;
}

/**
 * Fetches every quote currency per 1 unit of `base` from Frankfurter, with
 * a hard timeout. Throws on any failure — callers handle the fallback.
 */
async function fetchLive(base) {
  if (typeof fetch !== "function") throw new Error("fetch is unavailable in this environment");

  var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  var timeoutId = controller ? setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS) : null;

  try {
    var url = API_BASE_URL + "?from=" + encodeURIComponent(base);
    var res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!res.ok) throw new Error("FX fetch failed with status " + res.status);
    var data = await res.json();
    if (!data || !data.rates) throw new Error("FX response missing rates");

    var rates = Object.assign({}, data.rates);
    rates[base] = 1; // Frankfurter omits the base currency from its own rates object
    return { rates: rates, fetchedAt: new Date().toISOString(), apiDate: data.date };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function fallbackRatesFor(base) {
  if (base === "USD") return Object.assign({}, FALLBACK_RATES_BASE_USD);
  var usdPerBase = FALLBACK_RATES_BASE_USD[base];
  if (!usdPerBase) return { USD: 1 };
  var result = {};
  Object.keys(FALLBACK_RATES_BASE_USD).forEach(function (code) {
    result[code] = FALLBACK_RATES_BASE_USD[code] / usdPerBase;
  });
  return result;
}

/**
 * Resolves a full rates table (every supported quote currency per 1 unit
 * of `base`). Never rejects — always resolves to a usable table, degrading
 * through fresh cache -> live fetch -> stale cache -> bundled fallback.
 *
 * @param {string} base
 * @returns {Promise<{rates: Object<string,number>, source: "cache"|"live"|"stale-cache"|"fallback", fetchedAt: string}>}
 */
export async function getRatesTable(base) {
  var cached = readCache(base);
  if (cached && isFresh(cached.fetchedAt)) {
    return { rates: cached.rates, source: "cache", fetchedAt: cached.fetchedAt };
  }

  try {
    var live = await fetchLive(base);
    writeCache(base, live.rates, live.fetchedAt);
    return { rates: live.rates, source: "live", fetchedAt: live.fetchedAt };
  } catch (e) {
    if (cached) {
      return { rates: cached.rates, source: "stale-cache", fetchedAt: cached.fetchedAt };
    }
    return { rates: fallbackRatesFor(base), source: "fallback", fetchedAt: FALLBACK_SNAPSHOT_DATE };
  }
}

/**
 * Looks up a single quote currency from a rates table returned by
 * getRatesTable(). Returns null if the currency isn't present.
 * @param {Object<string,number>} rates
 * @param {string} quoteCurrency
 * @returns {number|null}
 */
export function rateFromTable(rates, quoteCurrency) {
  if (!rates || typeof rates[quoteCurrency] !== "number") return null;
  return rates[quoteCurrency];
}
