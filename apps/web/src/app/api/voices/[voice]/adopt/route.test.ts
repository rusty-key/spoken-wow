/**
 * Adopting points the slot at a voice in the caller's account by its id. What is pinned here is
 * that nothing in the account is renamed, and that only a voice the caller's key reaches is taken.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listAccountVoices, pointVoice, clearPointer, recordClone, recordActivity } = vi.hoisted(() => ({
  listAccountVoices: vi.fn(),
  pointVoice: vi.fn(async () => {}),
  clearPointer: vi.fn(async () => {}),
  recordClone: vi.fn(async () => {}),
  recordActivity: vi.fn(async () => {}),
}));

vi.mock("@/lib/voices/authz", () => ({
  requireVoiceViewer: async () => ({
    session: { user: { id: "admin" } },
    lang: "deDE",
    manager: true,
    denied: null,
  }),
}));
vi.mock("@/lib/generation/authz", () => ({
  requireApiKey: async () => ({ key: "el-key", denied: null }),
}));
vi.mock("@/lib/generation/status", () => ({ invalidateStatus: () => {} }));
vi.mock("@/lib/activity/store", () => ({ recordActivity }));
vi.mock("@/lib/voices/clones", () => ({ recordClone }));
vi.mock("@/lib/voices/pointers", () => ({ pointVoice, clearPointer }));
vi.mock("@/lib/voices/elevenlabs", () => ({ listAccountVoices }));

import { POST } from "./route";
import { UPSTREAM_FAILED } from "@/lib/upstream-failed";

const SLOT = "spirithealer";

function adopt(body: unknown) {
  return POST(
    new Request(`https://example.com/api/voices/${SLOT}/adopt?lang=deDE`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ voice: SLOT }) },
  );
}

describe("POST /api/voices/[voice]/adopt", () => {
  beforeEach(() => {
    pointVoice.mockClear();
    clearPointer.mockClear();
    recordClone.mockClear();
    listAccountVoices.mockResolvedValue([
      { voiceId: "lib1", name: "Grim Sage", category: "professional" },
      { voiceId: "stock1", name: "Roger", category: "premade" },
      { voiceId: "old", name: "spirithealer@deDE", category: "cloned" },
    ]);
  });

  it("points the slot at the picked voice for the caller and records it", async () => {
    const response = await adopt({ voiceId: "lib1" });
    expect(response.status).toBe(201);
    expect(pointVoice).toHaveBeenCalledWith({ lang: "deDE", slot: SLOT, voiceId: "lib1", userId: "admin" });
    expect(recordClone).toHaveBeenCalledWith(
      expect.objectContaining({ voice: SLOT, voiceId: "lib1", sampleCount: 0, lang: "deDE" }),
    );
  });

  it("takes a premade voice, which cannot be renamed", async () => {
    expect((await adopt({ voiceId: "stock1" })).status).toBe(201);
    expect(pointVoice).toHaveBeenCalledWith(expect.objectContaining({ voiceId: "stock1" }));
  });

  it("goes back to the voice named for the slot by dropping the pointer", async () => {
    expect((await adopt({ voiceId: "old" })).status).toBe(201);
    expect(clearPointer).toHaveBeenCalledWith({ lang: "deDE", slot: SLOT, userId: "admin" });
    expect(pointVoice).not.toHaveBeenCalled();
  });

  it("refuses a voice that is not in the account", async () => {
    expect((await adopt({ voiceId: "elsewhere" })).status).toBe(404);
    expect(pointVoice).not.toHaveBeenCalled();
  });

  it("answers an upstream failure when the account cannot be read", async () => {
    listAccountVoices.mockRejectedValueOnce(new Error("invalid_api_key"));
    expect((await adopt({ voiceId: "lib1" })).status).toBe(UPSTREAM_FAILED);
    expect(pointVoice).not.toHaveBeenCalled();
  });
});
