import { beforeEach, describe, expect, it, vi } from "vitest";

const { draftFromClip, access, key } = vi.hoisted(() => ({
  draftFromClip: vi.fn(async () => ({ voice_design_prompt: "p", preview_text: "t" })),
  access: { allowed: true },
  key: { value: "g-key" as string | null },
}));

vi.mock("@/lib/voice-design/access", async (original) => ({
  ...(await original<typeof import("@/lib/voice-design/access")>()),
  requireDesigner: async () =>
    access.allowed
      ? { session: { user: { id: "u1" } }, lang: "enUS", denied: null }
      : { session: null, lang: null, denied: Response.json({}, { status: 403 }) },
}));
vi.mock("@/lib/generation/authz", () => ({
  requireApiKey: async (_user: string, provider: string) =>
    key.value ? { key: key.value, denied: null } : { key: null, denied: Response.json({ key: provider }, { status: 428 }) },
}));
vi.mock("@/lib/voice-design/analyse", () => ({ draftFromClip }));

const { POST } = await import("./route");

const post = (body: unknown) =>
  POST(new Request("https://example.com/api/voices/design/draft?lang=enUS", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/voices/design/draft", () => {
  beforeEach(() => {
    access.allowed = true;
    key.value = "g-key";
    draftFromClip.mockClear();
  });

  it("drafts on the caller's Gemini key", async () => {
    const response = await post({ slot: "orc-male-peon" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ draft: { voice_design_prompt: "p", preview_text: "t" } });
    expect(draftFromClip).toHaveBeenCalledWith({ lang: "enUS", slot: "orc-male-peon", apiKey: "g-key" });
  });

  it("refuses somebody without configure", async () => {
    access.allowed = false;
    expect((await post({ slot: "orc-male-peon" })).status).toBe(403);
    expect(draftFromClip).not.toHaveBeenCalled();
  });

  it("sends somebody without a Gemini key to their profile", async () => {
    key.value = null;
    expect((await post({ slot: "orc-male-peon" })).status).toBe(428);
    expect(draftFromClip).not.toHaveBeenCalled();
  });

  it("needs a slot", async () => {
    expect((await post({})).status).toBe(400);
  });
});
