import { expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ refusal: null as Response | null }));

vi.mock("@/lib/api-key", () => ({ readApiKey: async () => "a-key" }));
vi.mock("@/lib/generation/preference", () => ({
  readPreference: async () => ({ provider: "elevenlabs", elevenlabs: { modelId: "eleven_v4", voiceSettings: {} }, fish: {} }),
}));
vi.mock("@/lib/blobs/keep", () => ({ storageRefusalResponse: async () => storage.refusal }));

const { requireSpeakerToKeep } = await import("./authz");

it("refuses a team with nowhere to keep the take, before anything is paid for", async () => {
  expect((await requireSpeakerToKeep("someone", "deDE")).speaker).not.toBeNull();

  storage.refusal = Response.json({ error: "connect a bucket" }, { status: 409 });
  const { speaker, denied } = await requireSpeakerToKeep("someone", "deDE");
  expect(speaker).toBeNull();
  expect(denied?.status).toBe(409);
});
