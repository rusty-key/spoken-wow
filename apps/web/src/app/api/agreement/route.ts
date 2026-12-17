/**
 * The signed-in person's voice actor agreement.
 *
 *   GET     { standing }: whether an upload is licensed now
 *   POST    { legalName, creditName, adult, accept, sha256, lang, email?, emailCode? }: accept the
 *           current version, as the page in `lang` showed it. `email` names another address than
 *           the account's, proved by the code `/api/agreement/email-code` mailed there
 *   DELETE  { note? }: withdraw (clause 4)
 *
 * Open to anyone signed in: an actor may accept before anybody grants them `record`, and must be
 * able to withdraw after a grant is taken away.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { emailCodeMatches } from "@/lib/agreement/email-code";
import {
  acceptAgreement,
  AgreementChangedError,
  AgreementClosedError,
  latestAgreement,
  standingAgreement,
  withdrawAgreement,
} from "@/lib/agreement/store";
import { normalEmail } from "@/lib/invites/store";
import { isLang } from "@/lib/lang";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_NAME = 200;
const MAX_NOTE = 2000;

export async function GET() {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  return Response.json({ standing: await standingAgreement(session.user.id) });
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= MAX_NAME ? value.trim() : null;
}

export async function POST(request: Request) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const body = objectOf(await bodyOf(request));
  if (!body) return bad("expected { legalName, creditName, adult, accept, sha256 }");

  const legalName = text(body.legalName);
  const creditName = text(body.creditName);
  if (!legalName) return bad("Enter your legal name.");
  if (!creditName) return bad("Enter the name to credit you as.");
  if (body.adult !== true) return bad("Only someone 18 or older can accept the agreement.");
  if (body.accept !== true) return bad("Tick that you have read and accept the agreement.");
  if (typeof body.sha256 !== "string") return bad("expected the sha256 of the text shown");
  if (!isLang(body.lang)) return bad("expected the page's language");

  // Notices go to this address, so a typed one needs the code mailed to it unless the actor's last
  // agreement already proved it. Sign-up does not verify the account's address, so that one is taken as given.
  const typed = typeof body.email === "string" && body.email.trim() ? body.email : null;
  const other = typed && normalEmail(typed);
  if (typed && !other) return bad("Enter an email address.");
  const named = other && other !== normalEmail(session.user.email) ? other : null;
  if (
    named &&
    named !== normalEmail((await latestAgreement(session.user.id))?.email ?? "") &&
    !emailCodeMatches(session.user.id, named, body.emailCode)
  ) {
    return bad(`Enter the code we emailed to ${named}, or ask for a new one.`);
  }

  try {
    const agreement = await acceptAgreement({
      userId: session.user.id,
      legalName,
      creditName,
      email: named ?? session.user.email,
      ipAddress: request.headers.get("x-real-ip")?.trim() || null,
      userAgent: request.headers.get("user-agent"),
      lang: body.lang,
      shownSha256: body.sha256,
    });
    return Response.json({ agreement }, { status: 201 });
  } catch (error) {
    if (error instanceof AgreementClosedError) return Response.json({ error: error.message }, { status: 503 });
    if (error instanceof AgreementChangedError) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
}

export async function DELETE(request: Request) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const body = objectOf(await bodyOf(request));
  const note = typeof body?.note === "string" ? body.note.slice(0, MAX_NOTE) : null;

  const withdrawn = await withdrawAgreement(session.user.id, note);
  if (!withdrawn) return Response.json({ error: "you have no agreement to withdraw" }, { status: 404 });
  return Response.json({ agreement: withdrawn });
}
