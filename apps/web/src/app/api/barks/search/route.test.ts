import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/session", () => ({ currentSession: async () => null }));

import { GET } from "./route";

describe("/api/barks/search", () => {
  it("refuses somebody signed out, as the page it serves does", async () => {
    const answer = await GET(new Request("http://test/api/barks/search?lang=enUS"));
    expect(answer.status).toBe(401);
  });
});
