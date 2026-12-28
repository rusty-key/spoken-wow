import { test } from "node:test";
import assert from "node:assert/strict";

import { isReady } from "./build-languages.mjs";

test("a language is offered however many stories it lacks", () => {
  assert.equal(isReady("deDE", 897, 848), true);
  assert.equal(isReady("deDE", 1, 848), true);
});

test("a language with no stories, or whose client's place names match nothing, is not offered", () => {
  assert.equal(isReady("itIT", 0, 800), false);
  assert.equal(isReady("deDE", 948, 0), false);
});
