import type { Game } from "@/lib/game";
import type { GrantRow } from "@/lib/grants/store";
import type { InviteRow } from "@/lib/invites/store";
import { withLang, type Lang, type Place } from "@/lib/lang";

/** What every /api/grants and /api/invites write answers; `invited` only to a PUT. */
export type Listing = { grants: GrantRow[]; invites: InviteRow[]; invited?: boolean };

/**
 * /api/grants from the browser. Every save answers with the whole listing, or says why not;
 * `error` is undefined when the route gave no reason, so each table keeps its own wording.
 */
export async function sendGrants(
  method: "GET" | "PUT" | "DELETE" | "POST",
  target: string,
  body?: unknown,
): Promise<Listing | { grants?: undefined; invites?: undefined; invited?: undefined; error?: string }> {
  const response = await fetch(target, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!response) return { error: "Could not reach the server." };
  const data = (await response.json().catch(() => ({}))) as Partial<Listing> & { error?: string };
  return response.ok && data.grants
    ? { grants: data.grants, invites: data.invites ?? [], invited: data.invited }
    : { error: data.error };
}

/** `place` names the team a grant goes into, where its language has several. */
export const giveGrants = (place: Place, email: string, capabilities: readonly string[]) =>
  sendGrants("PUT", withLang(place, "/api/grants"), { email, lang: place.lang, capabilities });

export const takeGrant = (place: Place, userId: string, capability: string) =>
  sendGrants("DELETE", withLang(place, `/api/grants?${new URLSearchParams({ userId, lang: place.lang, capability })}`));

/**
 * The Users page's own: it belongs to no team, so it names the game a `text` grant is of, and is
 * answered with every grant on the site.
 */
export const giveSiteGrants = (lang: Lang, email: string, capabilities: readonly string[], game: Game | null) =>
  sendGrants("PUT", "/api/grants?site=1", { email, lang, capabilities, ...(game && { game }) });

export const takeSiteGrant = (lang: Lang, userId: string, capability: string, game: Game | null) =>
  sendGrants(
    "DELETE",
    `/api/grants?${new URLSearchParams({ site: "1", userId, lang, capability, ...(game && { game }) })}`,
  );

export const listGrants = (place: Place) => sendGrants("GET", withLang(place, "/api/grants"));

export const resendInvite = (place: Place, id: string) => sendGrants("POST", withLang(place, `/api/invites/${id}/resend`));

export const revokeInvite = (place: Place, id: string) => sendGrants("DELETE", withLang(place, `/api/invites/${id}`));
