/** Who may reach the infill routes, and what is refused before anything is spent. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let session: { user: { id: string; role: string } } | null;
vi.mock("@/lib/session", () => ({ currentSession: async () => session }));
vi.mock("@/lib/teams/kind", async (original) => ({ ...(await original<object>()), aiAllowedIn: async () => true }));

const makeClip = vi.fn();
vi.mock("@/lib/infill/make", () => ({ makeClip, suggestSpans: vi.fn(), InfillError: class extends Error {} }));
vi.mock("@/lib/infill/store", () => ({
  infillPage: async () => ({ lines: [], total: 0, page: 1, pages: 1 }),
  infillTake: async (file: string) => (file === "known" ? { version: 3, line: { originalText: "Hail, $c." } } : null),
  isInfillAudio: async () => false,
}));
vi.mock("@/lib/blobs/keep", () => ({ storageRefusalResponse: async () => null }));
vi.mock("@/lib/api-key", () => ({ readApiKey: async () => "key" }));

const { GET, POST } = await import("./route");
const { GET: spans } = await import("./spans/route");
const { GET: audio } = await import("./audio/[sha]/route");

const url = "http://localhost/api/infill";
const post = (body: object, at = url) => POST(new Request(at, { method: "POST", body: JSON.stringify(body) }));
const good = { file: "known", takeVersion: 3, race: "orc", class: "mage", spans: [{ start: 0, end: 1 }] };

beforeEach(() => {
  session = { user: { id: "u", role: "admin" } };
  makeClip.mockReset().mockResolvedValue({ ok: true, clip: { id: "1" } });
});

describe("infill", () => {
  it.each([null, { user: { id: "u", role: "user" } }])("refuses everybody but a site admin", async (who) => {
    session = who;
    const sha = { params: Promise.resolve({ sha: "a".repeat(64) }) };
    const answers = [await GET(new Request(url)), await post(good), await spans(new Request(`${url}/spans`)), await audio(new Request(url), sha)];
    expect(answers.map((each) => each.status)).toEqual([403, 403, 403, 403]);
    expect(makeClip).not.toHaveBeenCalled();
  });

  it("is English only", async () => {
    expect((await post(good, `${url}?lang=deDE`)).status).toBe(400);
  });

  it("passes on only the tokens the line has", async () => {
    expect((await post(good)).status).toBe(200);
    expect(makeClip.mock.calls[0][2]).toEqual({ race: null, class: "mage" });
  });

  it("refuses an unknown line, a replaced take and spans that are not numbers", async () => {
    expect((await post({ ...good, file: "other" })).status).toBe(404);
    expect((await post({ ...good, takeVersion: 2 })).status).toBe(409);
    expect((await post({ ...good, spans: [{ start: "0", end: 1 }] })).status).toBe(400);
    expect(makeClip).not.toHaveBeenCalled();
  });
});
