import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/session", () => ({
  currentSession: async () => ({ user: { id: "actor", email: "account@example.org" } }),
}));
vi.mock("@/lib/email", () => ({ sendEmail: async () => true }));

const accepted = vi.hoisted(() => [] as { email: string }[]);
const last = vi.hoisted(() => ({ email: null as string | null }));
vi.mock("@/lib/agreement/store", async (original) => ({
  ...(await original<typeof import("@/lib/agreement/store")>()),
  latestAgreement: async () => (last.email ? { email: last.email } : null),
  acceptAgreement: async (acceptance: { email: string }) => {
    accepted.push(acceptance);
    return acceptance;
  },
}));

process.env.BETTER_AUTH_SECRET ??= "test-secret";

const { POST } = await import("./route");
const { POST: SEND_CODE } = await import("./email-code/route");
const email = await import("@/lib/email");

const post = (handler: typeof POST, body: unknown) =>
  handler(new Request("http://x/api/agreement", { method: "POST", body: JSON.stringify(body) }));
const acceptWith = (extra: object) =>
  post(POST, { legalName: "Erika", creditName: "Erika", adult: true, accept: true, sha256: "x", lang: "enUS", ...extra });

beforeEach(() => {
  accepted.length = 0;
  last.email = null;
});

describe("the address an agreement names", () => {
  it("is the account's when no other is given", async () => {
    expect((await acceptWith({})).status).toBe(201);
    expect(accepted[0].email).toBe("account@example.org");
  });

  it("is the account's when the other is the same address", async () => {
    expect((await acceptWith({ email: " Account@Example.org " })).status).toBe(201);
    expect(accepted[0].email).toBe("account@example.org");
  });

  it("refuses another address without its code", async () => {
    const response = await acceptWith({ email: "contracts@example.org", emailCode: "12345678" });
    expect(response.status).toBe(400);
    expect(accepted).toHaveLength(0);
  });

  it("takes the address the last agreement named without a new code", async () => {
    last.email = "contracts@example.org";
    expect((await acceptWith({ email: "Contracts@example.org" })).status).toBe(201);
    expect(accepted[0].email).toBe("contracts@example.org");
  });

  it("refuses something that is not an address", async () => {
    expect((await acceptWith({ email: "not an address" })).status).toBe(400);
    expect(accepted).toHaveLength(0);
  });

  it("takes another address with the code mailed to it", async () => {
    const mailed: string[] = [];
    vi.spyOn(email, "sendEmail").mockImplementation(async (_to, _subject, text) => {
      mailed.push(text);
      return true;
    });
    expect((await post(SEND_CODE, { email: "contracts@example.org" })).status).toBe(200);
    const code = mailed[0].match(/\b\d{8}\b/)![0];

    expect((await acceptWith({ email: "contracts@example.org", emailCode: code })).status).toBe(201);
    expect(accepted[0].email).toBe("contracts@example.org");
  });
});
