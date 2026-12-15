/**
 * The signed agreement as a PDF: the copy each side keeps, attached to both emails and offered
 * for download on the agreement page.
 *
 * Laid out like the PDF the voice actors first saw: English on the left, the translation shown
 * on the right, clause beside clause, and the acceptance record where the signatures were.
 */
import "server-only";

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

import { langName } from "@/lib/lang";
import { SITE } from "@/lib/site";

import type { Agreement } from "./store";
import { AGREEMENT_VERSION, ENGLISH, translationFor, type Creator, type Document } from "./text";

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 50;
const GAP = 18;
const SIZE = 9.5;
const LEADING = 13;
const INK = rgb(0.1, 0.12, 0.17);
const MUTED = rgb(0.4, 0.42, 0.47);

type Fonts = { regular: PDFFont; bold: PDFFont };

/**
 * The text with what Helvetica cannot draw replaced, since pdf-lib throws on it. Only what an
 * actor typed can hit this (a name in Cyrillic, say); the emailed text keeps it exactly.
 */
function drawable(font: PDFFont): (text: string) => string {
  const known = new Set(font.getCharacterSet());
  return (text) =>
    [...text.normalize("NFC")]
      .map((char) => (known.has(char.codePointAt(0)!) || char === " " ? char : "?"))
      .join("");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const tried = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(tried, size) > width) {
      lines.push(line);
      line = word;
    } else {
      line = tried;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** One column's run of text: a bold heading, then its paragraphs. */
type Block = { heading?: string; paragraphs: string[] };

/**
 * A block's lines, with a blank line between paragraphs. Blank lines rather than smaller gaps,
 * so every row of a column pair is the same height and neither column shifts the other.
 */
function blockLines(block: Block, fonts: Fonts, width: number): { text: string; bold: boolean }[] {
  const lines: { text: string; bold: boolean }[] = [];
  if (block.heading) {
    for (const text of wrap(block.heading, fonts.bold, SIZE, width)) lines.push({ text, bold: true });
  }
  block.paragraphs.forEach((paragraph, index) => {
    if (index > 0) lines.push({ text: "", bold: false });
    for (const text of wrap(paragraph, fonts.regular, SIZE, width)) lines.push({ text, bold: false });
  });
  return lines;
}

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(
    readonly pdf: PDFDocument,
    readonly fonts: Fonts,
  ) {
    this.newPage();
  }

  newPage() {
    this.page = this.pdf.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - MARGIN;
  }

  room(height: number) {
    if (this.y - height < MARGIN) this.newPage();
  }

  line(text: string, options: { x?: number; size?: number; bold?: boolean; color?: typeof INK } = {}) {
    const size = options.size ?? SIZE;
    this.room(size + 4);
    this.page.drawText(text, {
      x: options.x ?? MARGIN,
      y: this.y - size,
      size,
      font: options.bold ? this.fonts.bold : this.fonts.regular,
      color: options.color ?? INK,
    });
    this.y -= size + 4;
  }

  paragraph(text: string, options: { size?: number; bold?: boolean; color?: typeof INK } = {}) {
    const size = options.size ?? SIZE;
    const font = options.bold ? this.fonts.bold : this.fonts.regular;
    for (const line of wrap(text, font, size, PAGE.width - 2 * MARGIN)) this.line(line, options);
  }

  /**
   * Blocks side by side, a line of each per row, breaking pages between rows. Split across a
   * page, each column carries on at the top of the next.
   */
  columns(blocks: Block[]) {
    const width = (PAGE.width - 2 * MARGIN - GAP * (blocks.length - 1)) / blocks.length;
    const columns = blocks.map((block) => blockLines(block, this.fonts, width));
    const rows = Math.max(...columns.map((column) => column.length));
    for (let row = 0; row < rows; row++) {
      this.room(LEADING);
      columns.forEach((column, index) => {
        const line = column[row];
        if (!line?.text) return;
        this.page.drawText(line.text, {
          x: MARGIN + index * (width + GAP),
          y: this.y - SIZE,
          size: SIZE,
          font: line.bold ? this.fonts.bold : this.fonts.regular,
          color: INK,
        });
      });
      this.y -= LEADING;
    }
  }

  rule() {
    this.room(12);
    this.y -= 4;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE.width - MARGIN, y: this.y },
      thickness: 0.5,
      color: MUTED,
    });
    this.y -= 8;
  }
}

/** The filled agreement and the record of its acceptance, as a PDF's bytes. */
export async function agreementPdf(creator: Creator, agreement: Agreement): Promise<Uint8Array> {
  // Only the current words are in the tree, so an older acceptance cannot be drawn faithfully.
  if (agreement.version !== AGREEMENT_VERSION) throw new OldVersionError();
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${ENGLISH.title}: ${agreement.creditName}`);
  const acceptedAt = new Date(agreement.acceptedAt);
  pdf.setAuthor(creator.name);
  pdf.setSubject(`Version ${agreement.version}, accepted ${acceptedAt.toISOString()}`);
  pdf.setCreationDate(acceptedAt);
  const fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const out = new Writer(pdf, fonts);
  const safe = drawable(fonts.regular);
  const talent = {
    legalName: safe(agreement.legalName),
    creditName: safe(agreement.creditName),
    email: safe(agreement.email),
  };

  const translation = agreement.shownLang ? translationFor(agreement.shownLang) : null;
  const docs: Document[] = translation ? [ENGLISH, translation] : [ENGLISH];

  out.paragraph(ENGLISH.title, { size: 15, bold: true });
  if (translation) out.paragraph(translation.title, { size: 11, bold: true, color: MUTED });
  out.line(`Version ${agreement.version}`, { color: MUTED });
  if (translation) out.paragraph(translation.note, { color: MUTED });
  out.rule();

  out.columns(
    docs.map((doc) => ({
      heading: doc.parties,
      paragraphs: [doc.creatorLine(creator), doc.talentLine(talent)],
    })),
  );
  for (const [index, section] of ENGLISH.sections.entries()) {
    out.rule();
    out.columns(docs.map((doc) => ({ heading: doc.sections[index].title, paragraphs: doc.sections[index].body })));
  }

  out.rule();
  out.paragraph(translation ? "Accepted electronically / Elektronisch angenommen" : "Accepted electronically", { bold: true, size: 11 });
  out.y -= 4;
  const record: [string, string][] = [
    ["Creator", `${creator.name}, by publishing this Agreement on ${SITE}`],
    ["Talent", `${talent.legalName} <${talent.email}>, signed in to their account`],
    ["Accepted at", utc(acceptedAt)],
    ["Version", agreement.version],
    ["Shown in", translation ? `English and ${langName(translation.lang)}` : "English"],
    ["SHA-256 of the offer", agreement.textSha256],
  ];
  if (agreement.withdrawnAt) {
    record.push(["Withdrawn at", utc(new Date(agreement.withdrawnAt))]);
  }
  for (const [label, value] of record) {
    out.room(LEADING);
    out.page.drawText(label, { x: MARGIN, y: out.y - SIZE, size: SIZE, font: fonts.bold, color: INK });
    out.page.drawText(value, { x: MARGIN + 110, y: out.y - SIZE, size: SIZE, font: fonts.regular, color: INK });
    out.y -= LEADING;
  }

  const pages = pdf.getPages();
  pages.forEach((page, index) => {
    page.drawText(`${index + 1} / ${pages.length}`, {
      x: PAGE.width - MARGIN - 30,
      y: MARGIN / 2,
      size: 8,
      font: fonts.regular,
      color: MUTED,
    });
  });
  return pdf.save();
}

const utc = (when: Date) => `${when.toISOString().replace("T", " ").slice(0, 19)} UTC`;

export class OldVersionError extends Error {
  constructor() {
    super("This acceptance is of an earlier version. Its copy is the one emailed when you accepted.");
    this.name = "OldVersionError";
  }
}

/** The file name a copy is saved under. */
export function agreementPdfName(agreement: Agreement): string {
  const who = agreement.creditName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "talent";
  return `Spoken-Voice-Acting-Agreement-${who}-${new Date(agreement.acceptedAt).toISOString().slice(0, 10)}.pdf`;
}
