import "server-only";

import { requireAdmin } from "@/lib/generation/authz";
import { BASE_LANG } from "@/lib/lang";

/** requireAdmin, in English alone. */
export async function requireInfill(request: Request): ReturnType<typeof requireAdmin> {
  const guard = await requireAdmin(request);
  if (guard.denied || guard.lang === BASE_LANG) return guard;
  return { lang: null, session: null, denied: Response.json({ error: "Infill is English only." }, { status: 400 }) };
}
