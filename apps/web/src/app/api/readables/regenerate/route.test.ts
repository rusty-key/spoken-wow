import { beforeEach, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ line: vi.fn(), book: vi.fn() }));

vi.mock("@/lib/generation/authz", () => ({
  requireIn: async () => ({ session: { user: { id: "u1" } }, lang: "deDE", denied: null }),
  requireSpeaker: async () => ({ speaker: {}, denied: null }),
}));
vi.mock("@/lib/blobs/keep", () => ({
  storageRefusalResponse: async () => Response.json({ error: "connect a bucket" }, { status: 409 }),
}));
vi.mock("@/lib/readables/regenerate", () => ({ regenerateBookLine: mocked.line, regenerateBook: mocked.book }));

const page = await import("./route");
const book = await import("./book/route");

beforeEach(() => {
  mocked.line.mockReset();
  mocked.book.mockReset();
});

it.each([
  ["a page", page, { lineId: "b:1" }, mocked.line],
  ["a book", book, { bookId: "1" }, mocked.book],
])("pays for nothing when the team has nowhere to keep %s", async (_what, route, body, generate) => {
  const response = await route.POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  expect(response.status).toBe(409);
  expect(generate).not.toHaveBeenCalled();
});
