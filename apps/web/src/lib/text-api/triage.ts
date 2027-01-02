import "server-only";

import { bodyOf, objectOf } from "@/lib/api-body";
import { isStatus, type ContributionStatus } from "@/lib/contributions/contributions";
import type { WordingPick } from "@/lib/contributions/correction";
import { INT32_MAX } from "@/lib/npc/npc";

import { invalid, parseList, type Filters } from "./respond";
import { BAD_VARIANT, isVariant } from "./types";

export function idOf(raw: unknown): number | null {
  const id = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof id === "number" && Number.isInteger(id) && id > 0 && id <= INT32_MAX ? id : null;
}

/** parseList, for a list whose cursor is the last id given. */
export function parsePage(
  request: Request,
  filters: Filters,
): { filter: Record<string, string | undefined>; after: number; limit: number } | Response {
  const list = parseList({ filters }, new URL(request.url).searchParams);
  if (list instanceof Response) return list;
  const { filter, cursor, limit } = list;
  if (cursor !== null && !/^\d{1,15}$/.test(cursor)) return invalid(`${cursor} is not a valid cursor`);
  return { filter, after: Number(cursor ?? 0), limit };
}

/** `rows` was read one past `limit`, which is how a further page shows. */
export function cut<T extends { id: number }>(rows: T[], limit: number): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  return { rows: page, nextCursor: rows.length > limit ? String(page[page.length - 1].id) : null };
}

/** Refuses a field not in `fields`: an ignored misspelling would accept something else than was asked. */
export async function fieldsOf(request: Request, fields: readonly string[]): Promise<Record<string, unknown> | Response> {
  const body = objectOf(await bodyOf(request));
  if (!body) return invalid("send a JSON object");
  const unknown = Object.keys(body).find((name) => !fields.includes(name));
  return unknown === undefined ? body : invalid(`unknown field ${unknown}: this takes ${fields.join(", ")}`);
}

export function decisionOf({ status, reason }: Record<string, unknown>): { status: ContributionStatus; reason: string | null } | Response {
  if (!isStatus(status)) return invalid("status must be accepted, rejected or new");
  if (reason !== undefined && (typeof reason !== "string" || status !== "rejected")) {
    return invalid("reason is text, and goes with rejected");
  }
  return { status, reason: reason ?? null };
}

const AS = ["new", "fix", "wording"] as const;

/** How a player's text is taken: a line the corpus lacks, a fix of one it has, or another wording beside it. */
type As = (typeof AS)[number];

type AcceptOptions = { as: As | undefined; pick: WordingPick | undefined; drops: string[] | undefined };

export function acceptOptions(body: Record<string, unknown>): AcceptOptions | Response {
  const { as, lineId, variant, drops } = body;
  if (as !== undefined && !(AS as readonly unknown[]).includes(as)) return invalid(`as must be ${AS.join(", ")}`);
  const picks = lineId !== undefined || variant !== undefined;
  if (picks && (typeof lineId !== "string" || variant === undefined)) {
    return invalid("lineId and variant go together: the wording to fix");
  }
  if (picks && !isVariant(variant)) return invalid(BAD_VARIANT);
  if (drops !== undefined && !(Array.isArray(drops) && drops.every((token) => typeof token === "string"))) {
    return invalid("drops must be a list of tokens");
  }
  if (as !== "fix" && (picks || drops !== undefined)) return invalid('lineId, variant and drops go with "as": "fix"');
  return {
    as: as as As | undefined,
    pick: picks ? { lineId: lineId as string, variant: variant as number } : undefined,
    drops: drops as string[] | undefined,
  };
}

/** Why a row whose words are another quest's (known.ts `misfiled`) cannot be accepted. */
export const MISFILED = "These are another quest's words, sent under this one by mistake: reject it.";

/**
 * Why `as` does not fit what the corpus holds now, or null. The caller must say it: guessed, a request
 * meant to fill a line would overwrite one that gained text since it was read.
 */
export function mismatch(as: As, changed: boolean): Response | null {
  if (as === "new" && changed) {
    return Response.json(
      { error: 'the corpus has other text for this line: send "as": "fix" to replace it, or "wording" to keep both', kind: "correction" },
      { status: 409 },
    );
  }
  if (as === "fix" && !changed) {
    return Response.json(
      { error: "the corpus has no different text for this line, so there is nothing to fix", kind: "not-a-correction" },
      { status: 409 },
    );
  }
  return null;
}
