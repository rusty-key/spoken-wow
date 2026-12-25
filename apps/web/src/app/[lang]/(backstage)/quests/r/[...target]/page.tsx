/**
 * Where the game's Report button sends a player.
 *
 * Not the explorer: someone arriving from the game is a player, not an editor. They see the
 * line, hear the take that is live, and file a report - nothing else.
 *
 * An address that resolves to nothing still renders the form. "The addon sent me to a page
 * that knows nothing about this quest" is information about the data module, and 404ing it
 * would throw that away.
 *
 * One catch-all segment serves both address shapes, so there is one page rather than two that
 * drift apart.
 */
import { pageLang, pagePlace, readingLang } from "@/lib/lang-server";
import { withLang } from "@/lib/lang";
import type { Metadata } from "next";
import Link from "@/components/LocaleLink";

import ReportForm from "@/components/ReportForm";
import { packReleases } from "@/lib/releases/store";
import ListenFirst from "@/components/reports/ListenFirst";
import { audioRelPath } from "@/lib/audio";
import { addressCorpus, formatTarget, parseTarget, pickLine, resolveTarget } from "@/lib/reports/target";
import { liveTake } from "@/lib/takes/store";
import { gameParam, readingGame } from "@/lib/reports/reading";
import { Contained } from "@/components/Width";
import { uiText } from "@/lib/ui-text";
import { cn } from "@/lib/utils";

async function words(lang: string) {
  return (await uiText(await readingLang(lang))).reports.landing;
}

export const metadata: Metadata = { title: "Report a voice line · VoiceOver" };

export const dynamic = "force-dynamic";

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string; target: string[] }>;
  searchParams: Promise<{ line?: string; file?: string; game?: string; variants?: string }>;
}) {
  const lang = await pageLang(params);
  const place = await pagePlace(lang);
  const t = await words(lang);
  const segments = (await params).target;
  const { line: chosen = null, file: played = null, game: asked, variants } = await searchParams;
  // From Spoken on Retail: its text and takes, not Classic's.
  const game = gameParam(asked);
  const target = parseTarget(segments);

  if (!target) {
    return (
      <main className="pt-6 pb-24">
        <Contained>
          <h1 className="text-xl font-semibold">{t.questsTitle}</h1>
          <p className="text-muted-foreground mt-1 mb-5 text-sm">{t.unknownAddress}</p>
          <ReportForm source="quests" target={segments.join("/")} lineId={null} game={game} fromGame />
        </Contained>
      </main>
    );
  }

  // Started before the lines, which it does not wait on.
  const releasing = packReleases("quests", lang);
  const lines =
    (await readingGame(lang, game, async () => resolveTarget(target, await addressCorpus(target, lang)))) ?? [];
  // One per lineId, which is what the reporter chooses between and what the report stores. A
  // follow-up line said after several of the speaker's quests is a corpus row per quest with
  // one id and one file, and listing each would offer the same words twice (and give React
  // two children with one key).
  const choices = [...new Map(lines.map((candidate) => [candidate.lineId, candidate])).values()];
  const line = pickLine(choices, chosen, played);
  // Which take is live, to bust the audio cache: without it someone returning to hear a fix
  // hears the browser's copy of the very clip they complained about, and reports it again.
  const [take, releases] = await Promise.all([
    line ? readingGame(lang, game, () => liveTake("quests", audioRelPath(line), lang)) : null,
    releasing,
  ]);
  const version = take?.version ?? null;

  return (
    <main className="pt-6 pb-24">
      <Contained>
        <h1 className="text-xl font-semibold">{t.questsTitle}</h1>
        <p className="text-muted-foreground mt-1 mb-5 text-sm">{t.arrived}</p>

        {take ? <ListenFirst className="mb-4" source="quests" recordedAt={take.createdAt} releases={releases} /> : null}

        {line ? (
          <section className="mb-6 rounded border p-4">
            <h2 className="font-medium">{line.questTitle ?? line.npcName}</h2>
            <p className="text-muted-foreground mt-1 text-xs">
              {line.npcName} · {line.voice}
            </p>
            <p className="mt-2 text-sm whitespace-pre-wrap">{line.text}</p>
            {/* No live take is the line a player heard in the fallback language and reported as
                missing in this one: the audio route has nothing to serve, so say so. */}
            {version === null ? (
              <p className="text-muted-foreground mt-3 text-sm">{t.noRecording}</p>
            ) : (
              <audio
                controls
                className="mt-3 w-full"
                src={withLang(place, `/api/quests/audio/${audioRelPath(line)}?v=${version}${game ? `&game=${game}` : ""}`)}
              />
            )}
          </section>
        ) : null}

        {/* Shown beside a line the played file picked too: the addon's file can be a sibling's
            (an alias, a fallback language), and only the reporter knows which they meant. */}
        {choices.length > 1 ? (
          <section className="mb-6 rounded border p-4">
            <h2 className="font-medium">{choices[0].npcName}</h2>
            <p className="text-muted-foreground mt-1 mb-2 text-sm">
              {line ? t.pickOther : t.whichLine}
            </p>
            <ul className="flex flex-col gap-2 text-sm">
              {choices.map((candidate) => {
                const current = candidate === line;
                return (
                <li key={candidate.lineId}>
                  <Link
                    href={`/quests/r/${formatTarget(target)}?line=${encodeURIComponent(candidate.lineId)}${game ? `&game=${game}` : ""}`}
                    className={cn("underline-offset-2 hover:underline", current && "font-medium")}
                    aria-current={current ? "true" : undefined}
                  >
                    {candidate.text.slice(0, 120)}
                    {candidate.text.length > 120 ? "…" : ""}
                  </Link>
                  {/* A quest given in two voices is the same words twice: the voice tells them apart. */}
                  <span className="text-muted-foreground text-xs">
                    {" "}
                    · {candidate.npcName} · {candidate.voice}
                  </span>
                </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {lines.length === 0 ? (
          <p className="text-muted-foreground mb-6 text-sm">{t.nothingMatches}</p>
        ) : null}

        <ReportForm source="quests" target={formatTarget(target)} lineId={line?.lineId ?? null} game={game} variants={variants} fromGame />
      </Contained>
    </main>
  );
}
