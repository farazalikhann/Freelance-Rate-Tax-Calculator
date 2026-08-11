/**
 * tests/lib/assert.js
 * ---------------------------------------------------------------------------
 * Minimal, dependency-free test reporter shared by every test file. Each
 * test file exports a `run()` that returns {pass, fail} counts; run-tests.js
 * aggregates them.
 * ---------------------------------------------------------------------------
 */

export function createReporter(suiteName) {
  var pass = 0;
  var fail = 0;

  function report(name, ok, detail) {
    var label = suiteName + " :: " + name;
    if (ok) {
      pass++;
      console.log("PASS - " + label);
    } else {
      fail++;
      console.log("FAIL - " + label + (detail ? " :: " + detail : ""));
    }
  }

  return {
    approx: function (name, actual, expected, tolerance) {
      tolerance = tolerance === undefined ? 0.01 : tolerance;
      var ok = Math.abs(actual - expected) <= tolerance;
      report(name, ok, "expected ~" + expected + ", got " + actual);
    },
    ok: function (name, condition, detail) {
      report(name, !!condition, detail);
    },
    deepEqual: function (name, actual, expected) {
      var a = JSON.stringify(actual);
      var e = JSON.stringify(expected);
      report(name, a === e, "expected " + e + ", got " + a);
    },
    counts: function () {
      return { pass: pass, fail: fail };
    }
  };
}
