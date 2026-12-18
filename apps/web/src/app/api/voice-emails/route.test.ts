import { describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ role: null as string | null }));
const sendNow = vi.hoisted(() => vi.fn(async () => 2));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => (who.role ? { user: { id: "u", role: who.role } } : null) } } }));
vi.mock("@/lib/voice-feedback/follow", () => ({ sendNow, waitingAddresses: async () => 0 }));
vi.mock("@/lib/voice-feedback/tick", () => ({ deliver: async () => true }));

const { POST } = await import("./route");

describe("POST /api/voice-emails", () => {
  it("sends nothing for anybody but the site admin", async () => {
    for (const role of [null, "user"]) {
      who.role = role;
      expect((await POST()).status).toBe(403);
    }
    expect(sendNow).not.toHaveBeenCalled();
  });

  it("sends what waits and says how many went", async () => {
    who.role = "admin";
    const response = await POST();
    expect(await response.json()).toEqual({ sent: 2, waiting: 0 });
  });
});
