/**
 * i18n/index.js
 * ---------------------------------------------------------------------------
 * Resolves a LocalizedText ({key, fallback, params}) against the active
 * locale's dictionary. Missing key -> the fallback English string is used,
 * so a translation gap never surfaces as raw key text or a blank UI.
 * ---------------------------------------------------------------------------
 */

import { en } from "./en.js";

const dictionaries = { en };

/**
 * Registers (or replaces) a locale's dictionary.
 * @param {string} code - e.g. "es"
 * @param {Object<string,string>} dictionary
 */
export function registerLocale(code, dictionary) {
  dictionaries[code] = dictionary;
}

function interpolate(template, params) {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, function (match, key) {
    return Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match;
  });
}

/**
 * Resolves a LocalizedText to a display string for the given locale.
 * @param {import("../engine/types.js").LocalizedText} localized
 * @param {string} [locale]
 * @returns {string}
 */
export function t(localized, locale) {
  if (!localized) return "";
  var dict = dictionaries[locale || "en"] || dictionaries.en;
  var template = dict[localized.key];
  if (template === undefined) return localized.fallback;
  return interpolate(template, localized.params);
}
