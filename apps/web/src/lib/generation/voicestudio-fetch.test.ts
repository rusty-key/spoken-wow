import { describe, expect, it } from "vitest";

const { publicFetch } = await import("./voicestudio-fetch");

describe("fetching a VoiceStudio service", () => {
  it("refuses a hostname that resolves to a private address", async () => {
    const failed = await publicFetch("https://localhost:8443/v1/audio/voices").catch((error: Error) => error);
    expect(failed).toBeInstanceOf(Error);
    expect(((failed as Error).cause as Error).message).toMatch(/resolves to a private address/);
  });
});
