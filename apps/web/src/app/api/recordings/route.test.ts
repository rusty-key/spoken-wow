/**
 * An upload is licensed only by a standing voice actor agreement, and ships under the credit
 * name agreed there.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = { user: { id: "actor", name: "Display Name", email: "a@example.invalid", role: "member" } };
let standing: { id: string; creditName: string } | null = null;
const commitRecording = vi.fn(async (upload: unknown) => ({ recording: upload }));

vi.mock("@/lib/generation/authz", () => ({
  requireIn: async () => ({ lang: "deDE", session, denied: null }),
}));
vi.mock("@/lib/blobs/keep", () => ({ storageRefusalResponse: async () => null }));
vi.mock("@/lib/recordings/target", () => ({
  recordingTarget: async () => ({ target: { source: "quests", file: "1-accept", lineId: "q:1:accept" }, denied: null }),
}));
vi.mock("@/lib/recordings/store", () => ({ commitRecording, listRecordings: vi.fn(), removeRecording: vi.fn() }));
vi.mock("@/lib/agreement/store", () => ({ standingAgreement: async () => standing }));

const { POST } = await import("./route");

function upload() {
  const form = new FormData();
  form.set("source", "quests");
  form.set("file", "1-accept");
  form.set("audio", new File([new Uint8Array([1, 2, 3])], "1-accept.ogg", { type: "audio/ogg" }));
  return POST(new Request("http://localhost/api/recordings?lang=deDE", { method: "POST", body: form }));
}

beforeEach(() => {
  standing = null;
  commitRecording.mockClear();
});

describe("POST /api/recordings", () => {
  it("refuses an actor with no standing agreement and keeps nothing", async () => {
    const response = await upload();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ agreement: true });
    expect(commitRecording).not.toHaveBeenCalled();
  });

  it("credits the name agreed to and ties the upload to the acceptance", async () => {
    standing = { id: "agreement-1", creditName: "Agreed Credit" };
    expect((await upload()).status).toBe(201);
    expect(commitRecording).toHaveBeenCalledWith(
      expect.objectContaining({ credit: "Agreed Credit", agreementId: "agreement-1", createdBy: "actor" }),
    );
  });
});
