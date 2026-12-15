/**
 * Voice actors' agreements against a real Postgres: the evidence an acceptance leaves, and that
 * a withdrawal sticks, are the row and its trigger.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Sent = { to: string; subject: string; text: string; files: string[] };
const sent: Sent[] = [];
vi.mock("@/lib/email", () => ({
  sendEmail: async (to: string, subject: string, text: string, _headers: unknown, attachments?: { filename: string }[]) => {
    sent.push({ to, subject, text, files: attachments?.map((file) => file.filename) ?? [] });
    return true;
  },
}));

/** The copies go out after the PDF is made, not before accept returns. */
async function mailed(count: number): Promise<Sent[]> {
  await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(count));
  return sent;
}

const { closeDb } = await import("@/lib/db");
const { asSystem } = await import("@/lib/teams/testing");
const {
  acceptAgreement,
  AgreementChangedError,
  AgreementClosedError,
  latestAgreement,
  offerSha256,
  resendCopy,
  standingAgreement,
  withdrawAgreement,
} = await import("./store");
const { AGREEMENT_VERSION } = await import("./text");

const USER = `test-agreement-${Math.random().toString(36).slice(2, 10)}`;
const CREATOR = { name: "Project Owner", handle: "owner", email: "owner@example.invalid" };

function accept(overrides: Partial<Parameters<typeof acceptAgreement>[0]> = {}) {
  return acceptAgreement({
    userId: USER,
    legalName: " Erika Mustermann ",
    creditName: "Erika",
    email: `${USER}@example.invalid`,
    adult: true,
    ipAddress: "203.0.113.7",
    userAgent: "test",
    lang: "enUS",
    shownSha256: offerSha256(CREATOR, overrides.lang ?? "enUS"),
    ...overrides,
  });
}

beforeAll(async () => {
  await asSystem.query(`insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Erika', $2, true)`, [
    USER,
    `${USER}@example.invalid`,
  ]);
});

beforeEach(async () => {
  vi.stubEnv("SPOKEN_AGREEMENT_CREATOR_NAME", CREATOR.name);
  vi.stubEnv("SPOKEN_AGREEMENT_CREATOR_HANDLE", CREATOR.handle);
  vi.stubEnv("SPOKEN_AGREEMENT_CREATOR_EMAIL", CREATOR.email);
  sent.length = 0;
  await asSystem.query(`delete from "actor_agreement" where "userId" = $1`, [USER]);
});

afterAll(async () => {
  await asSystem.query(`delete from "actor_agreement" where "userId" = $1`, [USER]);
  await asSystem.query(`delete from "user" where "id" = $1`, [USER]);
  await closeDb();
});

describe("acceptAgreement", () => {
  it("records what was accepted and mails both sides the filled copy", async () => {
    const made = await accept();
    expect(made).toMatchObject({ version: AGREEMENT_VERSION, legalName: "Erika Mustermann", creditName: "Erika" });
    expect(made.textSha256).toBe(offerSha256(CREATOR, "enUS"));
    expect(made.shownLang).toBeNull();
    expect(await standingAgreement(USER)).toMatchObject({ id: made.id });

    expect((await mailed(2)).map((mail) => mail.to).sort()).toEqual([CREATOR.email, `${USER}@example.invalid`].sort());
    for (const mail of sent) {
      expect(mail.files).toEqual([expect.stringMatching(/^Spoken-Voice-Acting-Agreement-Erika-.*\.pdf$/)]);
      expect(mail.text).toContain("Erika Mustermann");
      expect(mail.text).toContain(CREATOR.name);
      expect(mail.text).toContain(made.textSha256);
    }
  });

  it("keeps the German shown beside the English, and mails both", async () => {
    const made = await accept({ lang: "deDE" });
    expect(made.shownLang).toBe("deDE");
    expect(made.textSha256).not.toBe(offerSha256(CREATOR, "enUS"));
    await vi.waitFor(() =>
      expect(
        sent.some(
          (mail) =>
            mail.to === CREATOR.email &&
            mail.text.includes("Volunteer Voice Acting & AI Protection Agreement") &&
            mail.text.includes("Verbindlich ist der englische Text."),
        ),
      ).toBe(true),
    );
  });

  it("shows English alone where no translation is checked, and accepts that", async () => {
    expect(offerSha256(CREATOR, "frFR")).toBe(offerSha256(CREATOR, "enUS"));
    expect((await accept({ lang: "frFR" })).shownLang).toBeNull();
  });

  it("refuses a hash of the English when the page showed German", async () => {
    await expect(accept({ lang: "deDE", shownSha256: offerSha256(CREATOR, "enUS") })).rejects.toBeInstanceOf(
      AgreementChangedError,
    );
  });

  it("returns the standing acceptance on a second click instead of a second contract", async () => {
    const first = await accept();
    const second = await accept({ creditName: "Someone Else" });
    expect(second.id).toBe(first.id);
    expect(second.creditName).toBe("Erika");
    const { rows } = await asSystem.query(`select count(*)::int as n from "actor_agreement" where "userId" = $1`, [USER]);
    expect(rows[0].n).toBe(1);
  });

  it("refuses words other than the ones the site offers now", async () => {
    await expect(accept({ shownSha256: "0".repeat(64) })).rejects.toBeInstanceOf(AgreementChangedError);
    expect(await standingAgreement(USER)).toBeNull();
  });

  it("refuses everyone while the project's side is not configured", async () => {
    vi.stubEnv("SPOKEN_AGREEMENT_CREATOR_EMAIL", "");
    await expect(accept()).rejects.toBeInstanceOf(AgreementClosedError);
  });

  it("refuses a minor in the schema too", async () => {
    await expect(
      asSystem.query(
        `insert into "actor_agreement" ("userId", "version", "textSha256", "legalName", "creditName", "email", "adult")
         values ($1, 'x', $2, 'a', 'b', 'c', false)`,
        [USER, "a".repeat(64)],
      ),
    ).rejects.toThrow();
  });
});

describe("resendCopy", () => {
  it("sends an earlier version's own words, with its PDF, not today's", async () => {
    const old = [{ title: "Old Agreement", parties: "Parties", creator: "C", talent: "T", sections: [{ title: "1.", body: ["Old words only."] }] }];
    await asSystem.query(
      `insert into "actor_agreement" ("userId", "version", "textSha256", "signed", "legalName", "creditName", "email", "adult")
       values ($1, '2000-01-01', $2, $3, 'Erika', 'Erika', $4, true)`,
      [USER, "a".repeat(64), JSON.stringify(old), `${USER}@example.invalid`],
    );
    expect(await resendCopy(USER)).toBe(true);
    const [mail] = await mailed(1);
    expect(mail.text).toContain("Old words only.");
    expect(mail.text).toContain("Version 2000-01-01");
    expect(mail.text).not.toContain(`Version ${AGREEMENT_VERSION}`);
    expect(mail.files).toHaveLength(1);
  });
});

describe("withdrawAgreement", () => {
  it("withdraws an earlier version that still stands, though the current one was never accepted", async () => {
    await asSystem.query(
      `insert into "actor_agreement" ("userId", "version", "textSha256", "signed", "legalName", "creditName", "email", "adult")
       values ($1, '2000-01-01', $2, '[]', 'Erika', 'Erika', $3, true)`,
      [USER, "a".repeat(64), `${USER}@example.invalid`],
    );
    expect(await standingAgreement(USER)).toBeNull();
    expect((await withdrawAgreement(USER, null))?.version).toBe("2000-01-01");
  });

  it("ends the licence for new uploads and tells the project removal is owed", async () => {
    await accept();
    await mailed(2);
    sent.length = 0;
    const withdrawn = await withdrawAgreement(USER, "please drop my name");
    expect(withdrawn?.withdrawnAt).not.toBeNull();
    expect(await standingAgreement(USER)).toBeNull();
    expect((await latestAgreement(USER))?.withdrawnAt).not.toBeNull();

    const toProject = sent.find((mail) => mail.to === CREATOR.email);
    expect(toProject?.text).toContain("please drop my name");
    expect(sent.some((mail) => mail.to === `${USER}@example.invalid`)).toBe(true);
  });

  it("lets the actor accept again afterwards, as a new row", async () => {
    const first = await accept();
    await withdrawAgreement(USER, null);
    const again = await accept();
    expect(again.id).not.toBe(first.id);
    expect(await standingAgreement(USER)).toMatchObject({ id: again.id });
  });

  it("is never undone, and an acceptance's terms never change", async () => {
    const made = await accept();
    await expect(
      asSystem.query(`update "actor_agreement" set "creditName" = 'Other' where "id" = $1`, [made.id]),
    ).rejects.toThrow(/only gains a withdrawal/);
    await withdrawAgreement(USER, null);
    await expect(
      asSystem.query(`update "actor_agreement" set "withdrawnAt" = null where "id" = $1`, [made.id]),
    ).rejects.toThrow(/never undone/);
  });

  it("answers null when nothing stands", async () => {
    expect(await withdrawAgreement(USER, null)).toBeNull();
  });
});
