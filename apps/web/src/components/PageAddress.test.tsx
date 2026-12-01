// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const sent = vi.fn();

beforeEach(() => {
  sent.mockReset();
  window.fetch = sent as unknown as typeof window.fetch;
  window.history.replaceState(null, "", "/crew-2/deDE/quests");
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for("spoken.pageAddress")];
  vi.resetModules();
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

const headerOf = (call: unknown[]) => new Headers((call[1] as RequestInit | undefined)?.headers).get("x-spoken-page");

test("an API call names the page it is made from, read when it is made", async () => {
  await import("./PageAddress");
  await window.fetch("/api/quests/search?q=1");
  expect(headerOf(sent.mock.calls[0])).toBe("/crew-2/deDE/quests");

  window.history.replaceState(null, "", "/deDE/places");
  await window.fetch(new Request(`${window.location.origin}/api/places/search`, { headers: { accept: "application/json" } }));
  expect(headerOf(sent.mock.calls[1])).toBe("/deDE/places");
  expect(new Headers((sent.mock.calls[1][1] as RequestInit).headers).get("accept")).toBe("application/json");
});

test("leaves other addresses alone", async () => {
  await import("./PageAddress");
  await window.fetch("https://www.wowhead.com/forever");
  await window.fetch("/landing/hero.jpg");
  expect(sent.mock.calls.map((call) => call[1])).toEqual([undefined, undefined]);
});
