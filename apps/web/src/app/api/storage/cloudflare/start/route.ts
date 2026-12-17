/** Sends a team admin to Cloudflare to grant access, keeping the state and PKCE verifier in a sealed cookie. */
import { requestPlace } from "@/lib/lang-server";
import { authorization, cookieFor } from "@/lib/storage/cloudflare";

import { withTeamAdmin } from "../../guard";

export const dynamic = "force-dynamic";

/** Long enough to sign in to Cloudflare and pick an account. */
const AUTHORIZE_MS = 10 * 60_000;

export const GET = withTeamAdmin(async (_request, { lang, userId }) => {
  const { url, state, verifier } = authorization();
  const { team } = await requestPlace(lang);
  const headers = new Headers({ Location: url });
  headers.append("Set-Cookie", cookieFor(userId, { step: "authorize", lang, team, state, verifier, until: Date.now() + AUTHORIZE_MS }));
  return new Response(null, { status: 303, headers });
});
