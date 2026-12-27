import { BAD_BOOK_ANSWER, bookAnswerOf, recordBookAnswer } from "@/lib/contributions/moderate";
import { gameOf } from "@/lib/teams/store";
import { contributionIn, unknownContribution } from "@/lib/text-api/contributions";
import { withToken } from "@/lib/text-api/guard";
import { invalid } from "@/lib/text-api/respond";
import { fieldsOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

const FIELDS = ["lineId", "bookId", "pageNumber", "newBook", "owner", "clear"];

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withToken(request, { need: "write", also: "text", noQuery: true }, async ({ lang, userId }) => {
    const { id: raw } = await params;
    const row = await contributionIn(lang, raw);
    if (!row) return unknownContribution(raw);
    const body = await fieldsOf(request, FIELDS);
    if (body instanceof Response) return body;
    const answer = bookAnswerOf(body);
    if (answer === undefined) return invalid(BAD_BOOK_ANSWER);
    return recordBookAnswer({ game: await gameOf(lang), locale: lang }, Number(row.id), answer, userId);
  });
}
