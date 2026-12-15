/** GET the signed-in person's signed agreement as a PDF, to keep. */
import { creator, latestAgreement } from "@/lib/agreement/store";
import { agreementPdf, agreementPdfName, OldVersionError } from "@/lib/agreement/pdf";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const party = creator();
  const agreement = await latestAgreement(session.user.id);
  if (!party || !agreement) return Response.json({ error: "you have not accepted the agreement" }, { status: 404 });

  try {
    const pdf = await agreementPdf(party, agreement);
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${agreementPdfName(agreement)}"`,
        // It carries a legal name: never kept by a proxy or a shared cache.
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof OldVersionError) return Response.json({ error: error.message }, { status: 410 });
    throw error;
  }
}
