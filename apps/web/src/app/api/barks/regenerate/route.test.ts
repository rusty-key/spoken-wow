/**
 * The one-line bark regenerate route. The session, its grants and the Speaker are mocked, and the
 * Speaker refuses to be asked anything, so no test here can reach a provider.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Grant } from "@/lib/permissions";

const viewer = vi.hoisted(() => ({ grants: [{ lang: "enUS", capability: "regenerate" }] as Grant[] }));

vi.mock("@/lib/session", () => ({ currentSession: async () => ({ user: { id: "test-bark-regen-route", role: null } }) }));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => ({ role: null, grants: viewer.grants }),
}));
vi.mock("@/lib/generation/authz", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/authz")>()),
  requireSpeaker: async () => ({
    speaker: {
      provider: "elevenlabs",
      modelId: "test-model",
      seedStrategy: "none",
      voices: async () => {
        throw new Error("the route test must not reach a provider");
      },
      missing: (voice: string) => voice,
      speak: async () => {
        throw new Error("the route test must not reach a provider");
      },
    },
    provider: "elevenlabs",
    key: "test-key",
    denied: null,
  }),
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/barks/regenerate?lang=enUS", { method: "POST", body: JSON.stringify(body) }));

afterAll(async () => {
  await closeDb();
});

describe("POST /api/barks/regenerate", () => {
  it("asks for a line id", async () => {
    expect((await post({})).status).toBe(400);
  });

  it("does not know a bark the table lacks", async () => {
    const response = await post({ lineId: "n:-1:orc-female-standard" });
    expect(response.status).toBe(404);
    expect((await response.json()).error).toContain("no bark");
  });
});
