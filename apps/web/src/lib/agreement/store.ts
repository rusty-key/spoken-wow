/**
 * Voice actors' acceptances of the agreement (migration 0159), and their withdrawals.
 *
 * An acceptance is a simple electronic signature (eIDAS art. 25): the signed-in account, the
 * words shown (version and hash), when, and from where. Both sides get the filled copy by email,
 * which is the durable copy each keeps.
 */
import "server-only";

import { createHash } from "node:crypto";

import { query } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { SITE } from "@/lib/site";

import type { Lang } from "@/lib/lang";

import { agreementPdf, agreementPdfName } from "./pdf";
import { acceptanceRecord, recordHeading, utc } from "./record";
import {
  AGREEMENT_VERSION,
  agreementText,
  docsText,
  ENGLISH,
  filledDocs,
  REMOVAL_DAYS,
  translationFor,
  type Creator,
  type FilledDoc,
  type Talent,
} from "./text";

export type Agreement = {
  id: string;
  version: string;
  textSha256: string;
  shownLang: Lang | null;
  /** The filled text as accepted, English first. */
  signed: FilledDoc[];
  legalName: string;
  creditName: string;
  email: string;
  acceptedAt: string;
  withdrawnAt: string | null;
};

const COLUMNS = `"id", "version", "textSha256", "shownLang", "signed", "legalName", "creditName", "email", "acceptedAt", "withdrawnAt"`;

/** The project's side, or null when the site has not been given it: then nobody can accept. */
export function creator(): Creator | null {
  const name = process.env.SPOKEN_AGREEMENT_CREATOR_NAME?.trim();
  const handle = process.env.SPOKEN_AGREEMENT_CREATOR_HANDLE?.trim();
  const email = process.env.SPOKEN_AGREEMENT_CREATOR_EMAIL?.trim();
  return name && handle && email ? { name, handle, email } : null;
}

const COPY_SUBJECT = `Your signed copy: ${ENGLISH.title}`;

/** The hash of the offer as a language's page shows it: English, and its translation if any. */
export function offerSha256(party: Creator, lang: Lang | null): string {
  return createHash("sha256").update(agreementText(party, lang)).digest("hex");
}

/** The person's acceptance of the current version that still stands, if any. */
export async function standingAgreement(userId: string): Promise<Agreement | null> {
  const rows = await query<Agreement>(
    `select ${COLUMNS} from "actor_agreement"
      where "userId" = $1 and "version" = $2 and "withdrawnAt" is null`,
    [userId, AGREEMENT_VERSION],
  );
  return rows[0] ?? null;
}

/** The person's newest acceptance of any version, withdrawn or not: what their page shows. */
export async function latestAgreement(userId: string): Promise<Agreement | null> {
  const rows = await query<Agreement>(
    `select ${COLUMNS} from "actor_agreement" where "userId" = $1 order by "acceptedAt" desc limit 1`,
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * The newest acceptance, and whether it is the one that licenses uploads now, in one query: a
 * standing acceptance is always the newest, since none can be made while one stands.
 */
export async function agreementOf(userId: string): Promise<{ standing: Agreement | null; latest: Agreement | null }> {
  const latest = await latestAgreement(userId);
  const standing = latest && latest.version === AGREEMENT_VERSION && !latest.withdrawnAt ? latest : null;
  return { standing, latest };
}

export class AgreementClosedError extends Error {
  constructor() {
    super("The agreement cannot be accepted on this site yet: the project's details are not set.");
    this.name = "AgreementClosedError";
  }
}

/** An adult's: the route refuses anyone else, and the column's check refuses them again. */
export type Acceptance = Talent & {
  userId: string;
  ipAddress: string | null;
  userAgent: string | null;
  /** The page's language, which decides the translation shown beside the English. */
  lang: Lang | null;
  /** The hash of the text the page showed. A different one means the words changed under them. */
  shownSha256: string;
};

export class AgreementChangedError extends Error {
  constructor() {
    super("The agreement changed while you were reading it. Reload the page and read it again.");
    this.name = "AgreementChangedError";
  }
}

/**
 * Record an acceptance of the current version and mail both sides the filled copy.
 *
 * Accepting again while one stands returns the standing one unchanged: a double click is not a
 * second contract, and the first one's terms are the ones agreed.
 */
export async function acceptAgreement(acceptance: Acceptance): Promise<Agreement> {
  const party = creator();
  if (!party) throw new AgreementClosedError();
  const sha256 = offerSha256(party, acceptance.lang);
  if (acceptance.shownSha256 !== sha256) throw new AgreementChangedError();
  const shown = translationFor(acceptance.lang)?.lang ?? null;
  const talent = {
    legalName: acceptance.legalName.trim(),
    creditName: acceptance.creditName.trim(),
    email: acceptance.email,
  };

  const rows = await query<Agreement>(
    `insert into "actor_agreement"
       ("userId", "version", "textSha256", "shownLang", "signed", "legalName", "creditName", "email", "adult", "ipAddress", "userAgent")
     values ($1, $2, $3, $4, $5, $6, $7, $8, true, $9, $10)
     on conflict ("userId", "version") where "withdrawnAt" is null do nothing
     returning ${COLUMNS}`,
    [
      acceptance.userId,
      AGREEMENT_VERSION,
      sha256,
      shown,
      JSON.stringify(filledDocs(party, shown, talent)),
      talent.legalName,
      talent.creditName,
      talent.email,
      acceptance.ipAddress,
      acceptance.userAgent,
    ],
  );
  const made = rows[0];
  if (!made) return (await standingAgreement(acceptance.userId))!;

  // Not awaited, after the row is written: a mail provider that is down must not undo an
  // acceptance. The page offers the copy again.
  const pdf = copyPdf(made);
  void mailCopy(made, made.email, COPY_SUBJECT, pdf);
  void mailCopy(made, party.email, `Voice actor agreement accepted by ${made.creditName}`, pdf);
  return made;
}

/** The PDF, or null when it cannot be made: the email then goes without it. */
function copyPdf(agreement: Agreement): Promise<Uint8Array | null> {
  return agreementPdf(agreement).catch((error) => {
    console.error("agreement: could not make the PDF", error);
    return null;
  });
}

/** The signed copy as text, with the PDF attached when there is one. */
async function mailCopy(agreement: Agreement, to: string, subject: string, pdf: Promise<Uint8Array | null>): Promise<boolean> {
  const bytes = await pdf;
  const attachments = bytes ? [{ filename: agreementPdfName(agreement), content: bytes }] : undefined;
  return sendEmail(to, subject, signedCopy(agreement), { attachments });
}

/** The filled agreement with the record of its acceptance, as both sides keep it. */
export function signedCopy(agreement: Agreement): string {
  return [
    docsText(agreement.version, agreement.signed),
    "",
    recordHeading(agreement),
    ...acceptanceRecord(agreement).map(([label, value]) => `${label}: ${value}`),
    "",
    `Read it again or withdraw: ${SITE}/agreement`,
  ].join("\n");
}

/** Mail the newest copy again, of any version and withdrawn or not, to its voice actor only. */
export async function resendCopy(userId: string): Promise<boolean> {
  const agreement = await latestAgreement(userId);
  if (!agreement) return false;
  return mailCopy(agreement, agreement.email, COPY_SUBJECT, copyPdf(agreement));
}

/**
 * End the person's involvement (clause 4): every standing acceptance is withdrawn, so no further
 * upload is licensed, and the project is told that removal is owed.
 */
export async function withdrawAgreement(userId: string, note: string | null): Promise<Agreement | null> {
  const trimmed = note?.trim() || null;
  const rows = await query<Agreement>(
    `update "actor_agreement" set "withdrawnAt" = now(), "withdrawNote" = $2
      where "userId" = $1 and "withdrawnAt" is null
      returning ${COLUMNS}`,
    [userId, trimmed],
  );
  const withdrawn = rows[0];
  if (!withdrawn) return null;

  const party = creator();
  const at = utc(withdrawn.withdrawnAt!);
  const lines = [
    `${withdrawn.creditName} (${withdrawn.legalName}, ${withdrawn.email}) withdrew from the ${ENGLISH.title} on ${at}.`,
    "",
    `Clause 4: before release, recast the role and do not use their recordings. After release, remove and replace their recordings in the next update or within ${REMOVAL_DAYS} days, and remove their name from the credits if they ask. Track it on ${SITE}/back/agreements.`,
    ...(trimmed ? ["", `Their note: ${trimmed}`] : []),
  ];
  if (party) void sendEmail(party.email, `Voice actor withdrew: ${withdrawn.creditName}`, lines.join("\n"));
  void sendEmail(
    withdrawn.email,
    `You withdrew from the ${ENGLISH.title}`,
    [
      `Your withdrawal was recorded on ${at}.`,
      "",
      `Your recordings will be removed and replaced in the next update, or within ${REMOVAL_DAYS} days. Copies players already downloaded cannot be recalled.`,
      "",
      `To take part again, accept the agreement again: ${SITE}/agreement`,
    ].join("\n"),
  );
  return withdrawn;
}
