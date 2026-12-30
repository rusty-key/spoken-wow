import { expect, test } from "vitest";

import { returnPath, signInHref } from "./auth-return";

test("keeps a page of the site, its query and its fragment, without language or team", () => {
  expect(returnPath("/listen/offer")).toBe("/listen/offer");
  expect(returnPath("/voices/design?offers=1#orc")).toBe("/voices/design?offers=1#orc");
  expect(returnPath("/deDE/quests?q=1")).toBe("/quests?q=1");
  expect(returnPath("/some-team/deDE/quests")).toBe("/quests");
});

test.each([
  "https://evil.example",
  "//evil.example",
  "/\\evil.example",
  "/\t/evil.example",
  "/.//evil.example",
  "/deDE//evil.example",
  "/some-team/deDE//evil.example",
  "javascript:alert(1)",
  "quests",
  "",
])("refuses %j, which is not a page of the site", (next) => {
  expect(returnPath(next)).toBeNull();
});

test("refuses what is no page to come back to", () => {
  for (const next of ["/", "/deDE", "/login", "/login?next=/quests", "/deDE/register", "/invite", "/reset-password?token=x", "/api/listen/votes", undefined, ["/quests", "/places"]]) {
    expect(returnPath(next)).toBeNull();
  }
  expect(returnPath("/invites")).toBe("/invites");
});

test("writes the page into the sign-in address", () => {
  expect(signInHref("/quests?q=a&b=c")).toBe("/login?next=%2Fquests%3Fq%3Da%26b%3Dc");
  expect(signInHref("/quests", "/register")).toBe("/register?next=%2Fquests");
  expect(signInHref("/")).toBe("/login");
});
