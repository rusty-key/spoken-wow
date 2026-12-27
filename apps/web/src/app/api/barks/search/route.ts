/**
 * The barks explorer's only read: the acting team's barks and takes. Another team's view,
 * recordings and text overrides are not offered for barks.
 */
import { backstageDenied, featureDenied } from "@/lib/backstage";
import { barkContext, voicedCatalogue } from "@/lib/barks/catalogue";
import { filtersFromParams } from "@/lib/barks/filters";
import { search } from "@/lib/barks/search";
import { knownRoster } from "@/lib/generation/voice-ready";
import { langParam, worksHere } from "@/lib/lang-server";
import { PAGE_SIZE } from "@/lib/page-size";
import { currentSession } from "@/lib/session";
import { refuseUnseenTeam } from "@/lib/teams/viewing";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const closed = (await backstageDenied()) ?? (await featureDenied("barks"));
  if (closed) return closed;
  const { lang, denied } = await langParam(request);
  if (denied) return denied;
  const refused = await refuseUnseenTeam(params, lang);
  if (refused) return refused;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const filters = filtersFromParams(params);
  const seesMadeBy = await worksHere(lang);
  if (!seesMadeBy) {
    filters.model = undefined;
    filters.author = undefined;
  }
  const [entries, context] = await Promise.all([voicedCatalogue(lang), barkContext(lang, seesMadeBy)]);
  if (entries.length === 0) {
    return Response.json(
      { error: "npc_bark holds no barks -- load them with: make quests-import-barks", code: "corpus_empty" },
      { status: 503 },
    );
  }

  // Every matching id, for "voice everything this filter matches". Only barks the viewer's
  // generator has a voice for: the queue drops the rest, so a quote that counted them would promise takes nobody gets.
  if (params.get("ids") === "1") {
    const written = search(entries, context, filters, 0, Number.MAX_SAFE_INTEGER).lines.filter((line) => line.written);
    const viewer = await currentSession();
    const roster = viewer && (await knownRoster(viewer.user.id, lang));
    const voiceOf = new Map(entries.map((entry) => [entry.id, entry.voice]));
    const speakable = roster ? written.filter((line) => roster.has(voiceOf.get(line.id) ?? "")) : written;
    return Response.json({
      ids: speakable.map((line) => line.id),
      skipped: { "voice-missing": written.length - speakable.length },
      dirtyFiles: written.filter((line) => line.dirty).map((line) => line.file),
      total: speakable.length,
      totalChars: speakable.reduce((sum, line) => sum + line.chars, 0),
    });
  }
  return Response.json(search(entries, context, filters, (page - 1) * PAGE_SIZE, PAGE_SIZE));
}
