/**
 * The access boundary for the generation routes.
 *
 * The sibling of lib/voices/authz.ts and 403 for the same reason: the role checks in
 * components only decide what to draw, so the server check cannot be skipped just because
 * the UI would not have offered the control.
 *
 * Two levels. Regenerating and reverting are a language grant; changing the global settings
 * is `admin`, because those settings apply to everything anyone generates afterwards.
 */
import { headers } from "next/headers";

import { readApiKey } from "@/lib/api-key";
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { KEY_PROVIDER_NAME, type KeyProvider, type Provider } from "@/lib/generation/providers";
import { readPreference } from "@/lib/generation/preference";
import { speakerFrom } from "@/lib/generation/speakers/for";
import type { Speaker } from "@/lib/generation/speakers/speaker";
import { auth } from "@/lib/auth";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { langParam } from "@/lib/lang-server";
import { NO_API_KEY } from "@/lib/no-api-key";
import { currentSession } from "@/lib/session";
import { viewerOf } from "@/lib/grants/store";
import { queuesOf, type Queue } from "@/lib/reports/reports";
import { canConfigureGeneration, isAdmin, langsWhere, mayIgnore, type Capability } from "@/lib/permissions";
import { aiAllowedIn, aiLangs, canHere, overrideCapability, spendsHere } from "@/lib/teams/kind";

export type Session = Awaited<ReturnType<typeof auth.api.getSession>>;

const FORBIDDEN = () => Response.json({ error: "not allowed" }, { status: 403 });

/**
 * The session, or a 403 to return.
 *
 * Returns the session rather than just a verdict because every caller needs the user id for
 * provenance, and fetching it twice would mean two session lookups per regenerated line.
 */
export async function requireRegenerate(): Promise<
  { session: NonNullable<Session>; denied: null } | { session: null; denied: Response }
> {
  return requireCapability("regenerate", BASE_LANG);
}

/**
 * The session, or a 403, for one capability in one language.
 *
 * `can` over the grants the viewer holds, and for an AI capability only in an AI team.
 */
export async function requireCapability(
  capability: Capability,
  lang: Lang,
): Promise<
  { session: NonNullable<Session>; denied: null } | { session: null; denied: Response }
> {
  const session = await currentSession();
  if (!session || !(await canHere(await viewerOf(session), capability, lang))) {
    return { session: null, denied: FORBIDDEN() };
  }
  return { session, denied: null };
}

export async function mayIgnoreIn(session: NonNullable<Session>, lang: Lang): Promise<boolean> {
  return mayIgnore(await viewerOf(session), lang);
}

export async function requireConfigure(): Promise<
  { session: NonNullable<Session>; denied: null } | { session: null; denied: Response }
> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !canConfigureGeneration(session.user.role)) {
    return { session: null, denied: FORBIDDEN() };
  }
  return { session, denied: null };
}

/**
 * The session, or a 403, for what only a global admin may do: say who an NPC is, and edit the
 * types an NPC can be. An NPC's type and voice hold in every language, so no language grant is
 * enough to set them.
 */
export async function requireAdminSession(): Promise<
  { session: NonNullable<Session>; denied: null } | { session: null; denied: Response }
> {
  const session = await currentSession();
  if (!session || !isAdmin(session.user.role)) return { session: null, denied: FORBIDDEN() };
  return { session, denied: null };
}

/**
 * requireAdminSession, with the page's language (`?lang=`): a rename is saved in it, and the
 * activity log files the answer under it.
 */
export async function requireAdmin(
  request: Request,
): Promise<
  | { lang: Lang; session: NonNullable<Session>; denied: null }
  | { lang: null; session: null; denied: Response }
> {
  const admin = await requireAdminIn(request);
  if (admin.denied) return admin;
  // An NPC's answer picks the voices its lines are generated in.
  if (!(await aiAllowedIn(admin.lang))) return { lang: null, session: null, denied: FORBIDDEN() };
  return admin;
}

/** requireAdmin without its AI gate, for what holds in a recorded language too. */
export async function requireAdminIn(
  request: Request,
): Promise<
  | { lang: Lang; session: NonNullable<Session>; denied: null }
  | { lang: null; session: null; denied: Response }
> {
  const { lang, denied } = await langParam(request);
  if (denied) return { lang: null, session: null, denied };
  const guard = await requireAdminSession();
  if (guard.denied) return { lang: null, session: null, denied: guard.denied };
  return { lang, session: guard.session, denied: null };
}

//------------------------------------------------------------------------------
// Credentials
//------------------------------------------------------------------------------

/**
 * The session of somebody who spends somewhere, or null: the gate on the routes that store a
 * key or a collaborator's generator settings. Somewhere includes a language grant -- a
 * translator who may regenerate Portuguese pays with their own key like anybody else.
 */
export async function currentSpender() {
  const session = await currentSession();
  return session && (await spendsHere(await viewerOf(session))) ? session : null;
}

export type KeyGuard = { key: string; denied: null } | { key: null; denied: Response };

const NO_KEY: Partial<Record<KeyProvider, string>> = {
  elevenlabs: "This spends ElevenLabs credits, and you have no key set.",
  fish: "This spends from your fish.audio balance, and you have no fish.audio key set.",
  voicestudio: "This generates with your own VoiceStudio service, and you have not connected one.",
};

function noKey(message: string): Response {
  return Response.json({ error: message, code: "no_api_key" }, { status: NO_API_KEY });
}

/**
 * The signed-in user's own key for a provider, for the routes that spend.
 *
 * Run AFTER a role guard, never instead of one: a key is a credential, not a permission,
 * and a member who pasted one must still be refused.
 *
 * There is no fallback to a server-wide ELEVENLABS_API_KEY or fish.audio key, deliberately.
 * With one, "who paid for this line" would have no answer. VoiceStudio has no balance, but
 * the machine it runs on is the collaborator's, so it is their own connection all the same.
 */
export async function requireApiKey(
  userId: string,
  provider: KeyProvider = "elevenlabs",
): Promise<KeyGuard> {
  const name = KEY_PROVIDER_NAME[provider];
  let key: string | null;
  try {
    key = await readApiKey(userId, provider);
  } catch {
    // A row that will not open means SPOKEN_SECRET_KEY changed under it. Saving the key
    // again is the fix, so this points at the same page as having none at all -- but it
    // says which of the two happened.
    return {
      key: null,
      denied: noKey(`Your stored ${name} key could not be read. Set it again in your profile.`),
    };
  }

  if (!key) {
    return {
      key: null,
      denied: noKey(NO_KEY[provider] ?? `This spends from your ${name} account, and you have no ${name} key set.`),
    };
  }

  return { key, denied: null };
}

export type SpeakerGuard =
  | { speaker: Speaker; provider: Provider; key: string; denied: null }
  | { speaker: null; provider: Provider; key: null; denied: Response };

/**
 * The signed-in user's Speaker: the provider they activated for `lang` on /voices, with their
 * own key for it. The 428 names that provider, so a collaborator who switched to fish.audio
 * without a key is told which key is missing.
 *
 * `provider` replaces the activated one for a line whose voice is pinned (pinned.ts). Still
 * their key and their settings: a pin decides who speaks, not who pays.
 */
export async function requireSpeaker(
  userId: string,
  lang: Lang,
  provider?: Provider,
): Promise<SpeakerGuard> {
  const preference = await readPreference(userId, lang);
  const chosen = provider ?? preference.provider;
  const { key, denied } = await requireApiKey(userId, chosen);
  if (denied) return { speaker: null, provider: chosen, key: null, denied };
  let speaker: Speaker;
  try {
    speaker = speakerFrom(chosen, key, preference, userId);
  } catch (error) {
    // A VoiceStudio connection saved under rules that have since tightened: saving it again
    // is the fix, so this is the same answer as having none.
    const why = error instanceof Error ? error.message : String(error);
    return { speaker: null, provider: chosen, key: null, denied: noKey(`${why}. Connect it again in your profile.`) };
  }
  return { speaker, provider: chosen, key, denied: null };
}

/** For a route that pays at once: also refused when the team has nowhere to keep the take. */
export async function requireSpeakerToKeep(userId: string, lang: Lang, provider?: Provider): Promise<SpeakerGuard> {
  const guard = await requireSpeaker(userId, lang, provider);
  if (guard.denied) return guard;
  const denied = await storageRefusalResponse(lang);
  return denied ? { speaker: null, provider: guard.provider, key: null, denied } : guard;
}

//------------------------------------------------------------------------------
// Language
//------------------------------------------------------------------------------


/**
 * A route acting in one language: the language from `?lang=`, and the session if it holds
 * `capability` there. Parsed in that order because what someone may do depends on where.
 */
export async function requireIn(
  request: Request,
  capability: Capability,
): Promise<
  | { lang: Lang; session: NonNullable<Session>; denied: null }
  | { lang: null; session: null; denied: Response }
> {
  const { lang, denied } = await langParam(request);
  if (denied) return { lang: null, session: null, denied };
  const guard = await requireCapability(capability, lang);
  if (guard.denied) return { lang: null, session: null, denied: guard.denied };
  return { lang, session: guard.session, denied: null };
}

/**
 * The language from `?lang=`, the session if it works either queue there, and which it works:
 * one queue's reports are not the other's to touch.
 */
export async function requireQueues(
  request: Request,
): Promise<
  | { lang: Lang; session: NonNullable<Session>; queues: Queue[]; denied: null }
  | { lang: null; session: null; queues: null; denied: Response }
> {
  const { lang, denied } = await langParam(request);
  if (denied) return { lang: null, session: null, queues: null, denied };
  const session = await currentSession();
  const queues = session ? queuesOf(await viewerOf(session), lang) : [];
  if (!session || !queues.length) return { lang: null, session: null, queues: null, denied: FORBIDDEN() };
  return { lang, session, queues, denied: null };
}

/**
 * The session, or a 403, for anybody who regenerates in any language, with those languages.
 *
 * For what is shared between them: there is one queue, and somebody queueing Portuguese is
 * watching the same panel as somebody queueing English. The languages are what the caller
 * may act on in it -- Stop cancels those and no others.
 */
export async function requireAnyRegenerate(): Promise<
  | { session: NonNullable<Session>; langs: Lang[]; denied: null }
  | { session: null; langs: null; denied: Response }
> {
  const session = await currentSession();
  const langs = await aiLangs(langsWhere(await viewerOf(session), "regenerate"));
  if (!session || langs.length === 0) return { session: null, langs: null, denied: FORBIDDEN() };
  return { session, langs, denied: null };
}

/** `requireIn` for a text override: regenerate in an AI team, record in a voice actor team. */
export async function requireOverride(request: Request): ReturnType<typeof requireIn> {
  const { lang, denied } = await langParam(request);
  if (denied) return { lang: null, session: null, denied };
  const guard = await requireCapability(await overrideCapability(lang), lang);
  if (guard.denied) return { lang: null, session: null, denied: guard.denied };
  return { lang, session: guard.session, denied: null };
}
