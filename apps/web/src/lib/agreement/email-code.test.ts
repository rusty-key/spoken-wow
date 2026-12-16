import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as { to: string; text: string }[]);
vi.mock("@/lib/email", () => ({
  sendEmail: async (to: string, _subject: string, text: string) => {
    sent.push({ to, text });
    return true;
  },
}));

process.env.BETTER_AUTH_SECRET ??= "test-secret";

const { CODES_PER_HOUR, CODE_MINUTES, emailCodeMatches, sendEmailCode } = await import("./email-code");

const codeIn = (text: string) => text.match(/\b\d{8}\b/)![0];
const MINUTE = 60_000;
let now = Date.UTC(2026, 11, 16, 12, 0, 0);
let user = 0;

beforeEach(() => {
  sent.length = 0;
  now += 24 * 60 * MINUTE;
  user += 1;
});

describe("agreement email codes", () => {
  it("accepts the code it mailed, for that person and address only", async () => {
    expect(await sendEmailCode(`u${user}`, "Me@Example.org", now)).toBe("sent");
    expect(sent[0].to).toBe("me@example.org");
    const code = codeIn(sent[0].text);

    expect(emailCodeMatches(`u${user}`, " me@example.ORG ", code, now)).toBe(true);
    expect(emailCodeMatches(`u${user}`, "me@example.org", code.replace(/(\d{4})/, "$1 "), now)).toBe(true);
    expect(emailCodeMatches(`u${user}`, "someone@example.org", code, now)).toBe(false);
    expect(emailCodeMatches(`other`, "me@example.org", code, now)).toBe(false);
    expect(emailCodeMatches(`u${user}`, "me@example.org", "", now)).toBe(false);
  });

  it(`still accepts a code ${CODE_MINUTES} minutes later, and not much after`, async () => {
    await sendEmailCode(`u${user}`, "me@example.org", now);
    const code = codeIn(sent[0].text);
    expect(emailCodeMatches(`u${user}`, "me@example.org", code, now + CODE_MINUTES * MINUTE)).toBe(true);
    expect(emailCodeMatches(`u${user}`, "me@example.org", code, now + 3 * CODE_MINUTES * MINUTE)).toBe(false);
  });

  it(`mails at most ${CODES_PER_HOUR} codes an hour for one person`, async () => {
    for (let n = 0; n < CODES_PER_HOUR; n += 1) {
      expect(await sendEmailCode(`u${user}`, `a${n}@example.org`, now + n)).toBe("sent");
    }
    expect(await sendEmailCode(`u${user}`, "more@example.org", now + CODES_PER_HOUR)).toBe("limited");
    expect(sent).toHaveLength(CODES_PER_HOUR);
    expect(await sendEmailCode(`u${user}`, "more@example.org", now + 61 * MINUTE)).toBe("sent");
  });

  it("refuses something that is not an address", async () => {
    expect(await sendEmailCode(`u${user}`, "not an address", now)).toBe("invalid");
    expect(sent).toHaveLength(0);
  });
});
