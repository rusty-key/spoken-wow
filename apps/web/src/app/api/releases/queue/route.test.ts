import { beforeEach, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ denied: null as Response | null }));
vi.mock("@/lib/generation/authz", () => ({ requireAdminSession: async () => ({ denied: who.denied }) }));
const releaseQueue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/releases/queue", () => ({ releaseQueue }));

import { GET } from "./route";

beforeEach(() => {
  who.denied = null;
  releaseQueue.mockReset().mockResolvedValue({ active: null, ahead: {} });
});

it("answers a site owner with the queue", async () => {
  expect(await (await GET()).json()).toEqual({ active: null, ahead: {} });
});

it("tells nobody else what other teams release", async () => {
  who.denied = new Response(null, { status: 403 });
  expect((await GET()).status).toBe(403);
  expect(releaseQueue).not.toHaveBeenCalled();
});
