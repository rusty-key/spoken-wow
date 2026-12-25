import { afterEach, expect, test, vi } from "vitest";

import { send } from "./context";

afterEach(() => vi.unstubAllGlobals());

const answering = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

test("throws on an answer cut off after a slow route's early 200", async () => {
  answering('   {"design":');
  await expect(send("https://spoken.quest/api/voices/design/d1/remix")).rejects.toThrow("POST /api/voices/design/d1/remix answered 200");
});

test("throws a slow route's failure sent in a 200 body", async () => {
  answering(' {"error":"Gemini failed (503): overloaded"}');
  await expect(send("/api/voices/design/d1/difference")).rejects.toThrow("Gemini failed (503): overloaded");
});
