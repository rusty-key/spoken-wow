/**
 * The signed-in person's voice actor agreement.
 *
 *   GET     { standing, latest }: whether an upload is licensed now, and what their page shows
 *   POST    { legalName, creditName, adult, accept, sha256, lang }: accept the current version, as
 *           the page in `lang` showed it
 *   DELETE  { note? }: withdraw (clause 4)
 *
 * Open to anyone signed in: an actor may accept before anybody grants them `record`, and must be
 * able to withdraw after a grant is taken away.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import {
  acceptAgreement,
  AgreementChangedError,
  AgreementClosedError,
  latestAgreement,
  standingAgreement,
  withdrawAgreement,
} from "@/lib/agreement/store";
import { isLang } from "@/lib/lang";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_NAME = 200;
const MAX_NOTE = 2000;

export async function GET() {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const [standing, latest] = await Promise.all([standingAgreement(session.user.id), latestAgreement(session.user.id)]);
  return Response.json({ standing, latest });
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

  try {
    const agreement = await acceptAgreement({
      userId: session.user.id,
      legalName,
      creditName,
      // The account's own address, which it proved it can read: the contract names where notice
      // reaches each side, and a typed address could be anybody's.
      email: session.user.email,
      adult: true,
      ipAddress: request.headers.get("x-real-ip")?.trim() || null,
      userAgent: request.headers.get("user-agent"),
      lang: body.lang,
      shownSha256: body.sha256,
    });
    return Response.json({ standing: agreement, latest: agreement }, { status: 201 });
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
  return Response.json({ standing: null, latest: withdrawn });
}
