/** Accepting, rejecting or reopening one contribution, with everything the site's review page may send along. */
import { normaliseText } from "@readables-tools/lib/text.mjs";

import { bookMatchOf, loadBookCorpus, matchBook } from "@/lib/contributions/book-match";
import { isStatus } from "@/lib/contributions/contributions";
import { isReaderGender } from "@/lib/contributions/gender";
import { lineStates } from "@/lib/contributions/known";
import { acceptCorrectionRequest, resolveOne } from "@/lib/contributions/moderate";
import { mayIgnore } from "@/lib/permissions";
import { gameOf } from "@/lib/teams/store";
import { contributionIn, contributionItems, unknownContribution } from "@/lib/text-api/contributions";
import { withToken } from "@/lib/text-api/guard";
import { invalid } from "@/lib/text-api/respond";
import { acceptOptions, fieldsOf, idOf, mismatch } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

const ACCEPT = ["text", "as", "lineId", "variant", "split", "drops", "bookMatch"];

const decided = (error: string) => Response.json({ error, kind: "changed" }, { status: 409 });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withToken(request, { need: "write", also: "text", noQuery: true }, async ({ lang, userId }, viewer) => {
    const { id: raw } = await params;
    const id = idOf(raw);
    const row = id === null ? null : await contributionIn(lang, id);
    if (id === null || !row) return unknownContribution(raw);

    const body = await fieldsOf(request, ["status", "reason", ...ACCEPT]);
    if (body instanceof Response) return body;
    const { status, reason, text, split } = body;
    if (!isStatus(status)) return invalid("status must be accepted, rejected or new");
    if (reason !== undefined && (typeof reason !== "string" || status !== "rejected")) {
      return invalid("reason is text, and goes with rejected");
    }
    const extra = status === "accepted" ? undefined : ACCEPT.find((name) => name in body);
    if (extra) return invalid(`${extra} goes with accepted`);
    if (text !== undefined && typeof text !== "string") return invalid("text must be a string");
    const options = acceptOptions(body);
    if (options instanceof Response) return options;
    const as = options.as ?? "new";
    if (split !== undefined && (!isReaderGender(split) || as !== "fix")) {
      return invalid('split is "m" or "f", and goes with "as": "fix"');
    }
    let bookMatch = bookMatchOf(body.bookMatch);
    if (body.bookMatch !== undefined && (!bookMatch || as !== "new")) {
      return invalid('bookMatch is a contribution\'s book.match, and goes with "as": "new"');
    }

    const game = await gameOf(lang);
    if (status === "accepted") {
      // Accepting a correction twice would put its text back over any edit made since.
      if (row.status === "accepted") return decided("this contribution is already accepted");
      if (text !== undefined && row.status !== "new") return decided("only a contribution still new takes an edit of its text");
      const words = text === undefined ? row : { ...row, text: normaliseText(text) };
      const match = row.source === "readables" ? matchBook(words, await loadBookCorpus(game)) : undefined;
      const changed = match ? match.kind === "correction" : (await lineStates(game, [words]))[0].kind === "changed";
      const refused = mismatch(as, changed);
      if (refused) return refused;
      // The accept matches again under its lock, and refuses a page that gained text since this look.
      bookMatch ??= match;
    }

    const { contribution, refused } =
      as === "new"
        ? await resolveOne(game, id, status, userId, {
            text,
            reason: reason ?? null,
            bookMatch,
            mayIgnore: status === "rejected" && mayIgnore(viewer, lang),
          })
        : await acceptCorrectionRequest(game, id, userId, {
            wording: as === "wording",
            pick: options.pick,
            split,
            text,
            drops: options.drops,
          });
    if (refused) return refused;
    const [item] = await contributionItems(lang, [contribution]);
    return Response.json({ lang, contribution: item });
  });
}
