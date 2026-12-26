/** GET /api/releases/queue: what the release queue is doing across every team, for the review page. Site owners only. */
import { requireAdminSession } from "@/lib/generation/authz";
import { releaseQueue } from "@/lib/releases/queue";

export const dynamic = "force-dynamic";

export async function GET() {
  const { denied } = await requireAdminSession();
  return denied ?? Response.json(await releaseQueue());
}
