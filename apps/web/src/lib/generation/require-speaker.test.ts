import { describe, expect, it, vi } from "vitest";

import { NO_API_KEY } from "@/lib/no-api-key";

vi.mock("@/lib/api-key", () => ({
  readApiKey: async () => JSON.stringify({ baseUrl: "http://voice.example.com", apiKey: "", model: "omnivoice", maxConcurrency: 1 }),
}));
vi.mock("@/lib/generation/preference", () => ({
  readPreference: async () => ({ provider: "voicestudio", elevenlabs: {}, fish: {} }),
}));

const { requireSpeaker } = await import("./authz");

describe("a stored VoiceStudio connection the current rules refuse", () => {
  it("asks for it to be connected again rather than failing the request", async () => {
    const { speaker, denied } = await requireSpeaker("someone", "enUS");
    expect(speaker).toBeNull();
    expect(denied?.status).toBe(NO_API_KEY);
    expect((await denied!.json()).error).toMatch(/connect it again/i);
  });
});
