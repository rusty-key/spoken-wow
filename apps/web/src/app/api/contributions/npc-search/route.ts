/**
 * Creatures, objects and items by name or id, for naming a quest contribution's speaker.
 * Admin only, as ../npc-identity is: the list exists to answer it.
 */
import type { NextRequest } from "next/server";

import { requireAdminSession } from "@/lib/generation/authz";
import { searchSpeakers } from "@/lib/names/speakers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { denied } = await requireAdminSession();
  if (denied) return denied;
  const q = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 200);
  return Response.json({ matches: await searchSpeakers(q) });
}
