import assert from "node:assert/strict";
import { test } from "node:test";

import { duration, progressLine } from "./bulk.mjs";

test("says the time left in hours, minutes or seconds", () => {
  assert.equal(duration(12.4), "12s");
  assert.equal(duration(250), "4m10s");
  assert.equal(duration(3900), "1h05m");
  assert.equal(duration(-5), "0s");
});

test("shows a count alone until there is a rate, then the rate and the time left", () => {
  assert.equal(progressLine("encoded", 0, 100, 0), "  encoded 0/100");
  assert.equal(progressLine("encoded", 10, 100, 5000), "  encoded 10/100 · 2.0/s · 45s left");
});
