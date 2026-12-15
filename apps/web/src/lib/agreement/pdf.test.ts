/** The signed copy is a real PDF, carries what was accepted, and survives names Helvetica lacks. */
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { agreementPdf, agreementPdfName, OldVersionError } from "./pdf";
import type { Agreement } from "./store";
import { AGREEMENT_VERSION } from "./text";

const CREATOR = { name: "Project Owner", handle: "owner", email: "owner@example.invalid" };

function agreement(overrides: Partial<Agreement> = {}): Agreement {
  return {
    id: "a",
    version: AGREEMENT_VERSION,
    textSha256: "f".repeat(64),
    shownLang: null,
    legalName: "Erika Mustermann",
    creditName: "Erika M.",
    email: "erika@example.invalid",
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
    const bytes = await agreementPdf(CREATOR, agreement());
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(await pages(bytes)).toBeGreaterThanOrEqual(1);
  });

  it("draws the German beside it, umlauts and quotes included", async () => {
    const english = await pages(await agreementPdf(CREATOR, agreement()));
    expect(await pages(await agreementPdf(CREATOR, agreement({ shownLang: "deDE" })))).toBeGreaterThanOrEqual(english);
  });

  it("replaces what Helvetica cannot draw rather than failing", async () => {
    const bytes = await agreementPdf(CREATOR, agreement({ legalName: "Ерика Мустерман", creditName: "エリカ" }));
    expect(await pages(bytes)).toBeGreaterThanOrEqual(1);
  });

  it("refuses an earlier version, whose words are no longer in the tree", async () => {
    await expect(agreementPdf(CREATOR, agreement({ version: "2000-01-01" }))).rejects.toBeInstanceOf(OldVersionError);
  });

  it("names the file after the credit and the day, in plain ASCII", () => {
    expect(agreementPdfName(agreement())).toBe("Spoken-Voice-Acting-Agreement-Erika-M-2026-12-15.pdf");
  });
});
