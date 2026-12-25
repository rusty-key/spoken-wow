import { describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ admin: false }));
const sendNow = vi.hoisted(() => vi.fn(async () => 2));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/generation/authz", () => ({
  requireAdminSession: async () => (who.admin ? { session: {}, denied: null } : { session: null, denied: new Response(null, { status: 403 }) }),
}));
vi.mock("@/lib/voice-feedback/follow", () => ({ sendNow, waitingAddresses: async () => 0 }));
vi.mock("@/lib/voice-feedback/tick", () => ({ deliver: async () => true }));

const { POST } = await import("./route");

describe("POST /api/voice-emails", () => {
  it("sends nothing for anybody but the site admin", async () => {
    who.admin = false;
    expect((await POST()).status).toBe(403);
    expect(sendNow).not.toHaveBeenCalled();
  });

  it("sends what waits and says how many went", async () => {
    who.admin = true;
    const response = await POST();
    expect(await response.json()).toEqual({ sent: 2, waiting: 0 });
  });
});
