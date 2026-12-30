"use client";

/**
 * The line a report is about, shown beside it.
 *
 * A triager's loop used to be: read the row, open the explorer in another tab, find the
 * line, listen, come back. The context that picked the voice, the text as it will be
 * spoken and the button that cuts a new take are here; the audio plays through the page's
 * transport bar, the same one both explorers use, so one line stops the previous one.
 *
 * Presentational: the row is fetched by ReportTable, which owns the transport bar the play
 * button starts.
 */
import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Pause, Play } from "lucide-react";
import { useState } from "react";

import OverrideDialog from "@/components/OverrideDialog";
import OutdatedNote from "@/components/OutdatedNote";
import LineHeading from "@/components/reports/LineHeading";
import { Button } from "@/components/ui/button";
import { detailOf, regenerateLine, type SourceLine } from "@/lib/reports/detail";

import type { ResultLine as QuestLine } from "@/lib/search";
import type { LineSource } from "@/lib/sections";

type Props = {
  source: LineSource;
  lineId: string;
  /** The line, or null once the lookup came back with none. Undefined while it is in flight. */
  line: SourceLine | null | undefined;
  /** Whether this visitor may spend credits. The page already gates the rest. */
  canRegenerate: boolean;
  /** Whether the speaker's name opens the NPC page. See LineHeading. */
  showNpcPage: boolean;
  /** Hands the new take's version up, so the player busts its cache. */
  onRegenerated: (version: number) => void;
  /** A rewrite was saved, so the panel and the row read the text that will be spoken next. */
  onRewritten: () => void;
  /** This line is sounding now, so its button pauses it. */
  playing: boolean;
  /** Points the page's transport bar at this line and starts it, or pauses it while it sounds. */
  onPlay: () => void;
};

export default function ReportDetail({
  source,
  lineId,
  line,
  canRegenerate,
  showNpcPage,
  onRegenerated,
  onRewritten,
  playing,
  onPlay,
}: Props) {
  const t = useUiText();
  const place = usePlace();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function regenerate() {
    setBusy(true);
    setError(null);
    setDone(false);

    const result = await regenerateLine(place, source, lineId);
    setBusy(false);
    if ("error" in result) return setError(result.error);

    setDone(true);
    onRegenerated(result.version);
  }

  if (line === undefined) {
    return <p className="text-muted-foreground px-3 py-3 text-sm">{t.reports.lookingUp}</p>;
  }

  // An address that resolves to nothing is itself worth reading: it means the corpus no
  // longer carries the line the report is about, which is information about the data
  // module rather than an error on this page.
  if (line === null) {
    return (
      <p className="text-muted-foreground px-3 py-3 text-sm">
        {t.reports.noLineAnyMore}
      </p>
    );
  }

  const detail = detailOf(place, source, line);

  return (
    <div className="flex flex-col gap-2 px-3 py-3">
      <div className="flex items-center gap-1">
        {detail.audioSrc === null ? null : (
          <Button
          size="icon-xs"
          variant="ghost"
          title={playing ? t.common.pause : t.reports.playThisLine}
          aria-label={playing ? t.common.pause : t.reports.playThisLine}
          onClick={onPlay}
        >
            {playing ? <Pause /> : <Play />}
          </Button>
        )}
        <div>
          <LineHeading detail={detail} showNpcPage={showNpcPage} asideClassName="ml-2" />
        </div>
      </div>

      {detail.text === null ? (
        <p className="text-muted-foreground text-sm italic">{t.reports.noStory}</p>
      ) : (
        <p className="text-sm whitespace-pre-wrap">{detail.text}</p>
      )}

      {detail.audioSrc === null ? (
        <p className="text-muted-foreground text-xs">{t.reports.noAudioOnFileLine}</p>
      ) : detail.stale ? (
        <OutdatedNote className="text-xs" />
      ) : null}

      {canRegenerate ? (
        <div className="flex items-center gap-3">
          {/* Nothing written in the language is nothing to voice: the server would refuse it. */}
          {detail.text === null ? null : (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void regenerate()}>
              {busy ? t.reports.regenerating : t.reports.regenerate}
            </Button>
          )}
          {/* Quests only: the override endpoint is theirs, and places and readables have no text a
              triager may edit - their lines are the corpus itself. */}
          {source === "quests" && !(line as QuestLine).missing?.text ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)}>
              {t.reports.rewrite}
            </Button>
          ) : null}
          {done && !busy ? (
            <span className="text-muted-foreground text-xs">{t.reports.takeSavedPlayAbove}</span>
          ) : null}
          {error ? <span className="text-destructive text-xs">{error}</span> : null}
        </div>
      ) : null}

      {/* "Wrong words" and "wrong voice" are the two complaints this panel answers, so the
          fix for the first is a press away from the fix for the second: rewrite, then
          regenerate, without leaving the triage list. */}
      {editing && source === "quests" ? (
        <OverrideDialog
          line={line as QuestLine}
          onSaved={() => {
            setEditing(false);
            onRewritten();
          }}
          // The moment's other lines took the text too, so the explorer is where to see them.
          onRewritten={() => {
            setEditing(false);
            onRewritten();
          }}
          onCancel={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}
