/** Reading requests to the contribution and report routes, whose ids are numbers and whose bodies are one action. */
import "server-only";

import { bodyOf, objectOf } from "@/lib/api-body";
import type { WordingPick } from "@/lib/contributions/correction";
import { INT32_MAX } from "@/lib/npc/npc";

import { invalid, PAGE_SIZE } from "./respond";

export function idOf(raw: unknown): number | null {
  const id = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof id === "number" && Number.isInteger(id) && id > 0 && id <= INT32_MAX ? id : null;
}

type Allowed = Readonly<Record<string, (value: string) => boolean>>;

/** `filters` says which values each parameter takes; anything else is refused, as parseList does. */
export function parsePage(
  request: Request,
  filters: Allowed,
): { filter: Record<string, string>; after: number; limit: number } | Response {
  const filter: Record<string, string> = {};
  let after = 0;
  let limit = PAGE_SIZE;
  for (const [name, value] of new URL(request.url).searchParams) {
    if (name === "cursor") {
      if (!/^\d{1,15}$/.test(value)) return invalid(`${value} is not a valid cursor`);
      after = Number(value);
    } else if (name === "limit") {
      limit = Number(value);
      if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE) {
        return invalid(`limit must be between 1 and ${PAGE_SIZE}`);
      }
    } else if (Object.hasOwn(filters, name)) {
      if (!filters[name](value)) return invalid(`${value} is not a valid ${name}`);
      filter[name] = value;
    } else {
      return invalid(`unknown parameter ${name}: this takes ${["cursor", "limit", ...Object.keys(filters)].join(", ")}`);
    }
  }
  return { filter, after, limit };
}

/** `rows` was read one past `limit`, which is how a further page shows. */
export function cut<T extends { id: number }>(rows: T[], limit: number): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  return { rows: page, nextCursor: rows.length > limit ? String(page[page.length - 1].id) : null };
}

/** The JSON object sent, with only `fields` in it: an ignored misspelling would accept something else than was asked. */
export async function fieldsOf(request: Request, fields: readonly string[]): Promise<Record<string, unknown> | Response> {
  const body = objectOf(await bodyOf(request));
  if (!body) return invalid("send a JSON object");
  const unknown = Object.keys(body).find((name) => !fields.includes(name));
  return unknown === undefined ? body : invalid(`unknown field ${unknown}: this takes ${fields.join(", ")}`);
}

export const AS = ["new", "fix", "wording"] as const;

/** How a player's text is taken: a line the corpus lacks, a fix of one it has, or another wording beside it. */
export type As = (typeof AS)[number];

export type AcceptOptions = { as: As | undefined; pick: WordingPick | undefined; drops: string[] | undefined };

export function acceptOptions(body: Record<string, unknown>): AcceptOptions | Response {
  const { as, lineId, variant, drops } = body;
  if (as !== undefined && !(AS as readonly unknown[]).includes(as)) return invalid(`as must be ${AS.join(", ")}`);
  const picks = lineId !== undefined || variant !== undefined;
  if (picks && (typeof lineId !== "string" || typeof variant !== "number" || !Number.isInteger(variant))) {
    return invalid("lineId and variant go together: the wording to fix");
  }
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

/**
 * Why `as` does not fit what the corpus holds now, or null. Said outright by the caller, never
 * guessed: a line that gained text since it was read would otherwise be overwritten by a request
 * meant to fill it.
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
