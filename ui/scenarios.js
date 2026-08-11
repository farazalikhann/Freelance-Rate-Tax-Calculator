/**
 * ui/scenarios.js
 * ---------------------------------------------------------------------------
 * Save up to 3 scenarios to localStorage for side-by-side comparison. Each
 * saved scenario stores the full raw form-field snapshot (so it can be
 * reloaded back into the form) plus a few pre-computed display figures (so
 * the comparison table doesn't need to re-run every country module for
 * scenarios that aren't currently selected).
 * ---------------------------------------------------------------------------
 */

var STORAGE_KEY = "freelanceCalcScenarios:v1";
var MAX_SCENARIOS = 3;

function hasLocalStorage() {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch (e) {
    return false;
  }
}

/**
 * @returns {Array<Object>}
 */
export function loadScenarios() {
  if (!hasLocalStorage()) return [];
  try {
    var raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function persist(scenarios) {
  if (!hasLocalStorage()) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(scenarios));
  } catch (e) {
    // Quota or privacy-mode errors are non-fatal — the save silently no-ops.
  }
}

/**
 * @param {Object} scenario - { id, label, fieldValues: {id: value}, display: {...} }
 * @returns {Array<Object>} the updated list
 */
export function saveScenario(scenario) {
  var scenarios = loadScenarios();
  if (scenarios.length >= MAX_SCENARIOS) return scenarios; // caller should check canSave() first
  scenarios.push(scenario);
  persist(scenarios);
  return scenarios;
}

/**
 * @param {string} id
 * @returns {Array<Object>} the updated list
 */
export function removeScenario(id) {
  var scenarios = loadScenarios().filter(function (s) { return s.id !== id; });
  persist(scenarios);
  return scenarios;
}

export function canSave() {
  return loadScenarios().length < MAX_SCENARIOS;
}

export function maxScenarios() {
  return MAX_SCENARIOS;
}
