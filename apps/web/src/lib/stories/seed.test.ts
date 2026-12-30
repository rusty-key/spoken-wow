import { expect, it } from "vitest";

import { seedTarget } from "./seed";

it.each(["spoken_dev", "spoken_prod_copy"])("seeds %s when it is named and connected", (name) => {
  expect(seedTarget(name, name)).toBeNull();
});

it.each([
  [undefined, "spoken_dev"],
  ["spoken", "spoken"],
  ["spoken_dev", "spoken"],
])("refuses %s while connected to %s", (asked, connected) => {
  expect(seedTarget(asked, connected)).toMatch(/refus/i);
});
