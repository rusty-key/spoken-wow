/** POST { email } mails the signed-in person a code proving they read an address other than their account's. */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { sendEmailCode } from "@/lib/agreement/email-code";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const email = objectOf(await bodyOf(request))?.email;
  if (typeof email !== "string") return bad("Enter an email address.");

  const outcome = await sendEmailCode(session.user.id, email);
  if (outcome === "invalid") return bad("Enter an email address.");
  if (outcome === "limited") return Response.json({ error: "Too many codes asked for. Try again in an hour." }, { status: 429 });
  if (outcome === "failed") return Response.json({ error: "The code could not be sent. Try again later." }, { status: 502 });
  return Response.json({ sent: true });
}
