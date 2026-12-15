/**
 * The signed agreement as a PDF: the copy each side keeps, attached to both emails and offered
 * for download on the agreement page.
 *
 * Laid out like the PDF the voice actors first saw: English on the left, the translation shown
 * on the right, clause beside clause, and the acceptance record where the signatures were. Drawn
 * from the text the acceptance kept, so a copy of any version is of the words accepted.
 */
import "server-only";

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

import { acceptanceRecord, recordHeading } from "./record";
import type { Agreement } from "./store";

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 50;
const GAP = 18;
const SIZE = 9.5;
const LEADING = 13;
const INK = rgb(0.1, 0.12, 0.17);
const MUTED = rgb(0.4, 0.42, 0.47);

type Fonts = { regular: PDFFont; bold: PDFFont };

/**
 * The text with what Helvetica cannot draw replaced, since pdf-lib throws on it: a name in
 * Cyrillic, say. The emailed text keeps it exactly.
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

type Style = { size?: number; bold?: boolean; color?: typeof INK };

/**
 * Lays text out top to bottom, breaking pages. Every string goes through `safe` before it is
 * measured or drawn, so nothing typed or configured can make pdf-lib throw.
 */
class Writer {
  page!: PDFPage;
  y = 0;
  private readonly safe: (text: string) => string;

  constructor(
    readonly pdf: PDFDocument,
    readonly fonts: Fonts,
  ) {
    this.safe = drawable(fonts.regular);
    this.newPage();
  }

  newPage() {
    this.page = this.pdf.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - MARGIN;
  }

  room(height: number) {
    if (this.y - height < MARGIN) this.newPage();
  }

  private font(bold?: boolean) {
    return bold ? this.fonts.bold : this.fonts.regular;
  }

  private lines(text: string, style: Style, width: number): string[] {
    return wrap(this.safe(text), this.font(style.bold), style.size ?? SIZE, width);
  }

  private draw(text: string, x: number, style: Style) {
    const size = style.size ?? SIZE;
    this.page.drawText(text, { x, y: this.y - size, size, font: this.font(style.bold), color: style.color ?? INK });
  }

  paragraph(text: string, style: Style = {}) {
    const size = style.size ?? SIZE;
    for (const line of this.lines(text, style, PAGE.width - 2 * MARGIN)) {
      this.room(size + 4);
      this.draw(line, MARGIN, style);
      this.y -= size + 4;
    }
  }

  /** A bold label and its value, as the acceptance record's rows. */
  row(label: string, value: string) {
    this.room(LEADING);
    this.draw(this.safe(label), MARGIN, { bold: true });
    this.draw(this.safe(value), MARGIN + 110, {});
    this.y -= LEADING;
  }

  /**
   * Blocks side by side, a line of each per row, breaking pages between rows. A blank line
   * parts paragraphs, rather than a smaller gap, so every row is the same height and neither
   * column shifts the other. Split across a page, each carries on at the top of the next.
   */
  columns(blocks: Block[]) {
    const width = (PAGE.width - 2 * MARGIN - GAP * (blocks.length - 1)) / blocks.length;
    const columns = blocks.map((block) => [
      ...(block.heading ? this.lines(block.heading, { bold: true }, width).map((text) => ({ text, bold: true })) : []),
      ...block.paragraphs.flatMap((paragraph, index) => [
        ...(index > 0 ? [{ text: "", bold: false }] : []),
        ...this.lines(paragraph, {}, width).map((text) => ({ text, bold: false })),
      ]),
    ]);
    const rows = Math.max(...columns.map((column) => column.length));
    for (let row = 0; row < rows; row++) {
      this.room(LEADING);
      columns.forEach((column, index) => {
        const line = column[row];
        if (line?.text) this.draw(line.text, MARGIN + index * (width + GAP), { bold: line.bold });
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

/** The agreement as accepted and the record of its acceptance, as a PDF's bytes. */
export async function agreementPdf(agreement: Agreement): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const acceptedAt = new Date(agreement.acceptedAt);
  pdf.setTitle(`${agreement.signed[0].title}: ${agreement.creditName}`);
  pdf.setSubject(`Version ${agreement.version}, accepted ${acceptedAt.toISOString()}`);
  pdf.setCreationDate(acceptedAt);
  const fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const out = new Writer(pdf, fonts);
  const [english, ...translations] = agreement.signed;

  out.paragraph(english.title, { size: 15, bold: true });
  for (const doc of translations) out.paragraph(doc.title, { size: 11, bold: true, color: MUTED });
  out.paragraph(`Version ${agreement.version}`, { color: MUTED });
  for (const doc of translations) if (doc.note) out.paragraph(doc.note, { color: MUTED });
  out.rule();

  out.columns(agreement.signed.map((doc) => ({ heading: doc.parties, paragraphs: [doc.creator, doc.talent] })));
  english.sections.forEach((_, index) => {
    out.rule();
    out.columns(agreement.signed.map((doc) => ({ heading: doc.sections[index]?.title, paragraphs: doc.sections[index]?.body ?? [] })));
  });

  out.rule();
  out.paragraph(recordHeading(agreement), { bold: true, size: 11 });
  out.y -= 4;
  for (const [label, value] of acceptanceRecord(agreement)) out.row(label, value);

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

/** The file name a copy is saved under. */
export function agreementPdfName(agreement: Agreement): string {
  const who = agreement.creditName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "talent";
  return `Spoken-Voice-Acting-Agreement-${who}-${new Date(agreement.acceptedAt).toISOString().slice(0, 10)}.pdf`;
}
