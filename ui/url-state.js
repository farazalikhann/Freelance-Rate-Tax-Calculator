/**
 * ui/url-state.js
 * ---------------------------------------------------------------------------
 * Encodes/decodes form field values as URL query parameters, so a result
 * can be bookmarked or shared. Generic over a field map rather than
 * hardcoding field names, so it doesn't need to change as more countries
 * add their own inputs.
 * ---------------------------------------------------------------------------
 */

/**
 * @typedef {Object} FieldDescriptor
 * @property {string} param - query param name
 * @property {string} id - element id
 * @property {"value"|"checked"} [prop] - defaults to "value"
 */

/**
 * @param {FieldDescriptor[]} fields
 * @param {Object<string,string>} extra - additional non-field params, e.g. mode/hoursMode
 */
export function updateURL(fields, extra) {
  var params = new URLSearchParams();

  fields.forEach(function (f) {
    var el = document.getElementById(f.id);
    if (!el) return;
    var value = f.prop === "checked" ? (el.checked ? "1" : "0") : el.value;
    params.set(f.param, value);
  });

  Object.keys(extra || {}).forEach(function (key) {
    params.set(key, extra[key]);
  });

  var newUrl = window.location.pathname + "?" + params.toString();
  window.history.replaceState(null, "", newUrl);
}

/**
 * @param {FieldDescriptor[]} fields
 * @returns {URLSearchParams}
 */
export function loadFromURL(fields) {
  var params = new URLSearchParams(window.location.search);
  if (!Array.from(params.keys()).length) return params;

  fields.forEach(function (f) {
    if (!params.has(f.param)) return;
    var el = document.getElementById(f.id);
    if (!el) return;
    if (f.prop === "checked") {
      el.checked = params.get(f.param) === "1";
    } else {
      el.value = params.get(f.param);
    }
  });

  return params;
}
