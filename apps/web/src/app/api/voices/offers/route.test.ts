import { beforeEach, describe, expect, it, vi } from "vitest";

const { makeOffer, account } = vi.hoisted(() => ({ makeOffer: vi.fn(async () => {}), account: { signedIn: true } }));

vi.mock("@/lib/session", () => ({ currentSession: async () => (account.signedIn ? { user: { id: "u1" } } : null) }));
vi.mock("@/lib/voice-offers/store", () => ({ makeOffer }));

const { DesignError } = await import("@/lib/voice-design/access");
const { POST } = await import("./route");

function offer(fields: Record<string, string | File> = {}) {
  const form = new FormData();
  const all = { voice: "orc-male-shady", audio: new File(["mp3"], "a.mp3"), original: "yes", link: "", prompt: "", ...fields };
  for (const [name, value] of Object.entries(all)) form.append(name, value);
  return POST(new Request("https://example.com/api/voices/offers", { method: "POST", body: form }));
}

describe("POST /api/voices/offers", () => {
  beforeEach(() => {
    account.signedIn = true;
    makeOffer.mockClear();
  });

  it("keeps an offer as the account that sent it", async () => {
    expect((await offer({ link: "https://elevenlabs.io/x", prompt: " calm " })).status).toBe(201);
    expect(makeOffer).toHaveBeenCalledWith(
      expect.objectContaining({ lang: "enUS", slot: "orc-male-shady", link: "https://elevenlabs.io/x", prompt: "calm", userId: "u1" }),
    );
  });

  it("counts a line break once, as the form does", async () => {
    const prompt = `${"x".repeat(1990)}\n\n\n\n\n\n\n\n\ny`;
    expect((await offer({ prompt })).status).toBe(201);
    expect(makeOffer).toHaveBeenCalledWith(expect.objectContaining({ prompt }));
  });

  it("says what the sender can act on, and keeps any other failure to the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    makeOffer.mockRejectedValueOnce(new DesignError("There is no voice orc-mail.", 404));
    expect(await (await offer()).json()).toEqual({ error: "There is no voice orc-mail." });
    const cause = new Error('insert violates "voice_offer_lang_fkey" at /srv/spoken');
    makeOffer.mockRejectedValueOnce(cause);
    const response = await offer();
    expect(response.status).toBeGreaterThanOrEqual(500);
    expect(await response.text()).not.toMatch(/voice_offer|srv/);
    expect(log).toHaveBeenCalledWith(expect.any(String), cause);
    log.mockRestore();
  });

  it("needs an account", async () => {
    account.signedIn = false;
    expect((await offer()).status).toBe(401);
    expect(makeOffer).not.toHaveBeenCalled();
  });

  it.each([
    ["no confirmation", { original: "" }],
    ["another site's link", { link: "https://evil.example/x" }],
    ["an empty file", { audio: new File([], "a.mp3") }],
    ["a prompt too long", { prompt: "x".repeat(2001) }],
  ])("refuses %s", async (_, fields) => {
    expect((await offer(fields)).status).toBe(400);
    expect(makeOffer).not.toHaveBeenCalled();
  });
});
