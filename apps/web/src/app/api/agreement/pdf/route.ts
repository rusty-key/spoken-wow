/** GET the signed-in person's newest signed agreement as a PDF, to keep. */
import { agreementPdf, agreementPdfName } from "@/lib/agreement/pdf";
import { latestAgreement } from "@/lib/agreement/store";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const agreement = await latestAgreement(session.user.id);
  if (!agreement) return Response.json({ error: "you have not accepted the agreement" }, { status: 404 });

  return new Response(Buffer.from(await agreementPdf(agreement)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${agreementPdfName(agreement)}"`,
      // It carries a legal name: never kept by a proxy or a shared cache.
      "Cache-Control": "private, no-store",
    },
  });
}
