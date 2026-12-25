/** The site admin's Send now for the voice-changed emails, which otherwise go out once a day. */
import { requireAdminSession } from "@/lib/generation/authz";
import { sendNow, waitingAddresses } from "@/lib/voice-feedback/follow";
import { deliver } from "@/lib/voice-feedback/tick";

export const dynamic = "force-dynamic";

export async function POST() {
  const { denied } = await requireAdminSession();
  if (denied) return denied;
  const sent = await sendNow(new Date(), deliver);
  return Response.json({ sent, waiting: await waitingAddresses() });
}
