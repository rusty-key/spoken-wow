/** Admin only: who speaks a line decides its voice in every language. */
import type { NextRequest } from "next/server";

import { requireAdminSession } from "@/lib/generation/authz";
import { langParam } from "@/lib/lang-server";
import { searchSpeakers } from "@/lib/names/speakers";
import { gameOf } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { denied } = await requireAdminSession();
  if (denied) return denied;
  const { lang, denied: refused } = await langParam(request);
  if (refused) return refused;
  const q = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 200);
  return Response.json({ matches: await searchSpeakers(await gameOf(lang), q) });
}
