/** POST mails the signed-in person their signed copy of the agreement again. */
import { resendCopy } from "@/lib/agreement/store";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST() {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  if (!(await resendCopy(session.user.id))) {
    return Response.json({ error: "no copy could be sent" }, { status: 404 });
  }
  return Response.json({ sent: true });
}
