/**
 * run-tests.js
 * ---------------------------------------------------------------------------
 * Runs every test suite (each a module exporting `run()`, sync or async)
 * and aggregates pass/fail counts. Add new country test files to SUITES
 * as they're built.
 *
 * Usage: node run-tests.js
 * ---------------------------------------------------------------------------
 */

import { run as runEngineTests } from "./tests/engine.test.js";
import { run as runUsTests } from "./tests/countries/us.test.js";
import { run as runUkTests } from "./tests/countries/uk.test.js";
import { run as runInTests } from "./tests/countries/in.test.js";
import { run as runCaTests } from "./tests/countries/ca.test.js";
import { run as runAuTests } from "./tests/countries/au.test.js";
import { run as runDeTests } from "./tests/countries/de.test.js";
import { run as runGenericTests } from "./tests/countries/generic.test.js";
import { run as runCurrencyTests } from "./tests/currency.test.js";

var SUITES = [
  runEngineTests,
  runUsTests,
  runUkTests,
  runInTests,
  runCaTests,
  runAuTests,
  runDeTests,
  runGenericTests,
  runCurrencyTests
];

var totalPass = 0;
var totalFail = 0;

for (var i = 0; i < SUITES.length; i++) {
  var counts = await SUITES[i]();
  totalPass += counts.pass;
  totalFail += counts.fail;
}

console.log("\n" + totalPass + " passed, " + totalFail + " failed.");
if (totalFail > 0) {
  process.exit(1);
}
