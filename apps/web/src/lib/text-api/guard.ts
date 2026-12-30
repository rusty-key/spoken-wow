/**
 * The access boundary for /api/v1, which has a token where the site's routes have a session.
 *
 * The grants are asked for on every request rather than when the token was made, so taking away
 * the grant that backs a token kills it at once instead of at its expiry.
 */
import "server-only";

import type { TeamId } from "@/lib/db";
import { grantsInTeam, viewerOf } from "@/lib/grants/store";
import type { Lang } from "@/lib/lang";
import { AI_CAPABILITIES, can, isAdmin, type Capability, type Viewer } from "@/lib/permissions";
import { mayWorkOnStories } from "@/lib/stories/access";
import { asTeams, memberTeams } from "@/lib/teams/acting";
import { aiAllowedIn, canOverride } from "@/lib/teams/kind";
import { defaultTeamOf, sharedLangs } from "@/lib/teams/store";
import { bearerToken } from "@/lib/tokens/store";
import type { TokenAccess } from "@/lib/tokens/types";

/** The original text, written under `text`, or the owner's team's overrides, under the grant canOverride checks. */
export type Layer = "original" | "override";

export type TokenContext = {
  tokenId: string;
  userId: string;
  role: string | null;
  lang: Lang;
  access: TokenAccess;
  generate: boolean;
  /** The layers this token may write; both false when it cannot write text. */
  layers: Record<Layer, boolean>;
};

export type TokenNeed = "read" | "write" | "generate" | "any";

/**
 * Which of a token's scopes its owner's grants back: text access needs `text` or the override grant,
 * generate needs `regenerate`. A scope the token does not carry is false. `layers` says which
 * text its owner may write: the original under `text`, their team's overrides under the
 * grant canOverride checks in the team they work `lang` in. `stories` is text access to the
 * stories alone, so it never opens the other text routes.
 */
export function backedScopes(
  viewer: Viewer | null,
  lang: Lang,
  access: TokenAccess,
  generate: boolean,
  overrideOk: boolean,
): { text: boolean; stories: boolean; generate: boolean; layers: Record<Layer, boolean> } {
  const layers = { original: can(viewer, "text", lang), override: overrideOk };
  return {
    text: access !== "none" && (layers.original || layers.override),
    stories: access !== "none" && mayWorkOnStories(viewer, lang),
    generate: generate && can(viewer, "regenerate", lang),
    layers,
  };
}

/**
 * The layer a write goes to: the one `requested`, or with none the original where the owner
 * holds `text`, so a maintainer's token writes what it always wrote, else their team's
 * overrides. A layer the owner may not write is a 403, anything else a 400.
 */
export function writeLayer(context: TokenContext, requested: unknown): Layer | Response {
  const refuse = (status: number, error: string) => Response.json({ error }, { status });
  if (requested === undefined) {
    if (context.layers.original) return "original";
    if (context.layers.override) return "override";
    return refuse(403, `this token's owner holds neither text nor regenerate in ${context.lang}`);
  }
  if (requested === "original") {
    return context.layers.original
      ? "original"
      : refuse(
          403,
          `this token's owner is not a text maintainer in ${context.lang}, so it writes only its team's overrides`,
        );
  }
  if (requested === "override") {
    return context.layers.override
      ? "override"
      : refuse(403, `this token's owner does not hold regenerate in ${context.lang}, so it cannot write overrides`);
  }
  return refuse(400, 'layer must be "original" or "override"');
}

/**
 * `need` is the scope the route works under: `read` and `write` need text access, `generate`
 * needs the generate flag, `any` takes either. Each is checked against the owner's grant now.
 * `also` is a grant a route needs on top: lexicon writes need `configure`, as on the site.
 * `ai` marks a route of AI tooling, refused in a voice actor team even to a token that may read;
 * generating and an AI `also` imply it.
 * `stories` lets text access through for whoever works on stories, who may hold neither text nor
 * regenerate: only for routes that hand out nothing else.
 * `noQuery` refuses a query string with a 400, worded as given or a default.
 */
export async function requireToken(
  request: Request,
  options: TokenOptions = {},
): Promise<{ context: TokenContext; denied: null } | { context: null; denied: Response }> {
  return checkToken(request, options);
}

/**
 * requireToken, with `work` acting as the token's owner. A token acts as its owner's membership,
 * never as a session or the page address the request may also carry: `work` runs in
 * the teams its grants were checked in where the language has several teams, and as no team
 * where it has one, which reads no membership. `viewer` is the owner with the grants checked.
 */
export async function withToken(
  request: Request,
  options: TokenOptions,
  work: (context: TokenContext, viewer: Viewer | null) => Promise<Response>,
): Promise<Response> {
  const { context, denied, teams, viewer } = await checkToken(request, options);
  if (denied) return denied;
  return asTeams(teams ?? new Map(), () => work(context, viewer));
}

type TokenOptions = { need?: TokenNeed; also?: Capability; ai?: true; noQuery?: true | string; stories?: true };

/**
 * The owner where the language has several teams, with only the grants of the team they act as.
 * Membership is read first, so a grant from another team, or from one left between the two reads,
 * never backs a write that lands in this one. A site owner in none of the teams works in the
 * first, as their session does with no choice made.
 */
async function ownerInTeam(
  userId: string,
  role: string | null,
  lang: Lang,
): Promise<{ viewer: Viewer; teams: Map<string, TeamId> }> {
  const teams = await memberTeams(userId);
  const first = isAdmin(role) && !teams.has(lang) ? await defaultTeamOf(lang) : undefined;
  if (first) teams.set(lang, first.id);
  return { viewer: { role, grants: await grantsInTeam(userId, lang, teams.get(lang) ?? null) }, teams };
}

async function checkToken(
  request: Request,
  options: TokenOptions,
): Promise<
  | { context: TokenContext; denied: null; viewer: Viewer | null; teams?: Map<string, TeamId> }
  | { context: null; denied: Response; viewer?: undefined; teams?: undefined }
> {
  const need = options.need ?? "read";
  const denied = (status: number, error: string) => ({
    context: null,
    denied: Response.json({ error }, { status }),
  });

  const token = await bearerToken(request);
  if (!token) return denied(401, "a valid API token is required");
  const lang = token.lang;
  if (!lang) return denied(403, "this token only submits community packs");

  // A language with one team reads no membership.
  const owner = (await sharedLangs()).has(lang)
    ? await ownerInTeam(token.userId, token.role, lang)
    : { viewer: await viewerOf({ user: { id: token.userId, role: token.role } }), teams: undefined };
  const { viewer } = owner;
  const hasText = token.access !== "none";
  const [aiOk, overrideOk] = await asTeams(owner.teams ?? new Map(), () =>
    Promise.all([aiAllowedIn(lang), canOverride(viewer, lang)]),
  );
  const backed = backedScopes(viewer, lang, token.access, token.generate, overrideOk);
  const textOk = backed.text || (options.stories === true && backed.stories);
  const generateOk = backed.generate;

  const noText = () =>
    hasText
      ? denied(403, `this token's owner holds neither text nor ${aiOk ? "regenerate" : "record"} in ${lang}`)
      : denied(403, "this token has no text access");
  const noGenerate = () =>
    token.generate
      ? denied(403, `this token's owner does not hold regenerate in ${lang}`)
      : denied(403, "this token cannot generate");

  if (need === "generate") {
    if (!generateOk) return noGenerate();
  } else if (need === "any") {
    if (!textOk && !generateOk) return hasText ? noText() : noGenerate();
  } else {
    if (!textOk) return noText();
    if (need === "write" && token.access !== "write") return denied(403, "this token is read-only");
  }
  if (options.also && !can(viewer, options.also, lang)) {
    return denied(403, `this token's owner does not hold ${options.also} in ${lang}`);
  }
  const ai = options.ai || need === "generate" || (options.also && AI_CAPABILITIES.includes(options.also));
  if (ai && !aiOk) {
    return denied(403, `this token's owner works in a voice actor team in ${lang}, which has no AI tools`);
  }
  if (options.noQuery && new URL(request.url).search) {
    return denied(400, options.noQuery === true ? "this takes no query string" : options.noQuery);
  }

  return {
    context: {
      tokenId: token.id,
      userId: token.userId,
      role: token.role,
      lang,
      // What the grants back, not what the token stores: `any` lets one scope through alone.
      access: textOk ? token.access : "none",
      generate: generateOk,
      layers: textOk && token.access === "write" ? backed.layers : { original: false, override: false },
    },
    denied: null,
    viewer,
    teams: owner.teams,
  };
}
