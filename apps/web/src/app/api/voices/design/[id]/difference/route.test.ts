import { afterEach, describe, expect, it, vi } from "vitest";

const { differenceFromLive } = vi.hoisted(() => ({ differenceFromLive: vi.fn() }));

vi.mock("@/lib/voice-design/access", async (original) => ({
  ...(await original<typeof import("@/lib/voice-design/access")>()),
  requireDesigner: async () => ({ session: { user: { id: "u1" } }, lang: "enUS", denied: null }),
}));
vi.mock("@/lib/generation/authz", () => ({ requireApiKey: async () => ({ key: "g-key", denied: null }) }));
vi.mock("@/lib/voice-design/difference", () => ({ differenceFromLive, differenceFromReference: vi.fn() }));

const { POST } = await import("./route");

const post = () =>
  POST(new Request("https://example.com/x?lang=enUS", { method: "POST", body: JSON.stringify({ position: 0, by: "gemini" }) }), {
    params: Promise.resolve({ id: "d1" }),
  });

afterEach(() => vi.useRealTimers());

describe("POST /api/voices/design/[id]/difference", () => {
  it("answers before Gemini does and keeps sending, so Cloudflare does not cut it off at 100 seconds", async () => {
    vi.useFakeTimers();
    let answer: (value: unknown) => void = () => {};
    differenceFromLive.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const pending = post();
    const early = await Promise.race([pending, vi.advanceTimersByTimeAsync(1_000).then(() => null)]);
    expect(early?.status).toBe(200);

    const reader = early!.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toBe(" ");
    await vi.advanceTimersByTimeAsync(95_000);
    const held = first + new TextDecoder().decode((await reader.read()).value);
    expect(held.trim()).toBe("");

    answer({ said: "brighter", by: "gemini" });
    let text = held;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += new TextDecoder().decode(chunk.value);
    expect(JSON.parse(text)).toEqual({ difference: { said: "brighter", by: "gemini" } });
  });

  it("says Gemini's failure in the body", async () => {
    differenceFromLive.mockRejectedValueOnce(new Error("Gemini failed (503): overloaded"));
    expect(await (await post()).json()).toEqual({ error: "Gemini failed (503): overloaded" });
  });
});
