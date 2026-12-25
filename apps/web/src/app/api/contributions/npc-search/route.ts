/** Admin only: who speaks a line decides its voice in every language. */
import type { NextRequest } from "next/server";

import { DEFAULT_GAME } from "@/lib/game";
import { requireAdminSession } from "@/lib/generation/authz";
import { searchSpeakers } from "@/lib/names/speakers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { denied } = await requireAdminSession();
  if (denied) return denied;
  const q = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 200);
  return Response.json({ matches: await searchSpeakers(DEFAULT_GAME, q) });
}
