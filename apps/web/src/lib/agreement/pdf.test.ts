/** The signed copy is a real PDF of the words accepted, and survives names Helvetica lacks. */
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { agreementPdf, agreementPdfName } from "./pdf";
import type { Agreement } from "./store";
import { AGREEMENT_VERSION, filledDocs, type Creator } from "./text";

const CREATOR: Creator = { name: "Project Owner", handle: "owner", email: "owner@example.invalid" };
const TALENT = { legalName: "Erika Mustermann", creditName: "Erika M.", email: "erika@example.invalid" };

function agreement(overrides: Partial<Agreement> = {}, creator = CREATOR): Agreement {
  const shownLang = overrides.shownLang ?? null;
  return {
    id: "a",
    version: AGREEMENT_VERSION,
    textSha256: "f".repeat(64),
    shownLang,
    signed: filledDocs(creator, shownLang, TALENT),
    ...TALENT,
    acceptedAt: "2026-12-15T10:00:00.000Z",
    withdrawnAt: null,
    ...overrides,
  };
}

async function pages(bytes: Uint8Array) {
  return (await PDFDocument.load(bytes)).getPageCount();
}

describe("agreementPdf", () => {
  it("draws the English agreement", async () => {
    const bytes = await agreementPdf(agreement());
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(await pages(bytes)).toBeGreaterThanOrEqual(1);
  });

  it("draws the German beside it, umlauts and quotes included", async () => {
    const english = await pages(await agreementPdf(agreement()));
    expect(await pages(await agreementPdf(agreement({ shownLang: "deDE" })))).toBeGreaterThanOrEqual(english);
  });

  it("draws an earlier version from the words it kept", async () => {
    const old = agreement({
      version: "2000-01-01",
      signed: [{ title: "Old Agreement", parties: "Parties", creator: "C", talent: "T", sections: [{ title: "1.", body: ["Old words."] }] }],
    });
    expect(await pages(await agreementPdf(old))).toBe(1);
  });

  it("replaces what Helvetica cannot draw, in a typed name or the Creator's", async () => {
    const bytes = await agreementPdf(
      agreement({ legalName: "Ерика Мустерман", creditName: "エリカ" }, { ...CREATOR, name: "Łukasz 🎙" }),
    );
    expect(await pages(bytes)).toBeGreaterThanOrEqual(1);
  });

  it("names the file after the credit and the day, in plain ASCII", () => {
    expect(agreementPdfName(agreement())).toBe("Spoken-Voice-Acting-Agreement-Erika-M-2026-12-15.pdf");
  });
});
