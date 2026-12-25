/** The record of one acceptance, the same in the emailed text and the PDF each side keeps. */
import "server-only";

import { langName } from "@/lib/lang";
import { SITE } from "@/lib/site";

import type { Agreement } from "./store";

export const utc = (at: string | Date) => `${new Date(at).toISOString().replace("T", " ").slice(0, 19)} UTC`;

/** Bilingual where a translation was shown, so the heading reads in both of the texts above it. */
export function recordHeading(agreement: Agreement): string {
  return agreement.shownLang ? "Accepted electronically / Elektronisch angenommen" : "Accepted electronically";
}

export function acceptanceRecord(agreement: Agreement): [string, string][] {
  return [
    ["Creator", `by publishing this Agreement on ${SITE}`],
    ["Talent", `${agreement.legalName} <${agreement.email}>, signed in to their account`],
    ["Accepted at", utc(agreement.acceptedAt)],
    ["Version", agreement.version],
    ["Shown in", agreement.shownLang ? `English and ${langName(agreement.shownLang)}` : "English"],
    ["SHA-256 of the offer", agreement.textSha256],
    ...(agreement.withdrawnAt ? [["Withdrawn at", utc(agreement.withdrawnAt)] as [string, string]] : []),
  ];
}
