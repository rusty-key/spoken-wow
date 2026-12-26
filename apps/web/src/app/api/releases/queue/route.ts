/** GET /api/releases/queue: the release queue across every team. Site owners only. */
import { requireAdminSession } from "@/lib/generation/authz";
import { releaseQueue } from "@/lib/releases/queue";

export const dynamic = "force-dynamic";

export async function GET() {
  const { denied } = await requireAdminSession();
  return denied ?? Response.json(await releaseQueue());
}
