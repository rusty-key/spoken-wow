/** The site admin's Send now for the voice-changed emails, which otherwise go out once a day. */
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { sendNow, waitingAddresses } from "@/lib/voice-feedback/follow";
import { deliver } from "@/lib/voice-feedback/tick";

export const dynamic = "force-dynamic";

export async function POST() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !isAdmin(session.user.role)) {
    return Response.json({ error: "not allowed" }, { status: 403 });
  }
  const sent = await sendNow(new Date(), deliver);
  return Response.json({ sent, waiting: await waitingAddresses() });
}
