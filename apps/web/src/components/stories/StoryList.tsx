"use client";

import { SearchIcon } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import { StateWord } from "@/components/catalogue/RowParts";
import { usePlace } from "@/components/LangProvider";
import Link from "@/components/LocaleLink";
import RegenerationPanel from "@/components/RegenerationPanel";
import { useCan } from "@/components/useCan";
import { useSession } from "@/lib/auth-client";
import { stopQueue } from "@/lib/generation/client";
import { storyHref } from "@/lib/links";
import { isAdmin } from "@/lib/permissions";
import { plural } from "@/lib/plural";
import type { StorySummary } from "@/lib/stories/store";
import { TELLERS, type ClipCounts } from "@/lib/stories/types";

import { StoryBatchDialogs } from "./StoryBatchDialogs";
import { TellersDialog } from "./TellersDialog";
import { useStoryBatch } from "./useStoryBatch";
import { TELLER_WORDS } from "./words";

/** What a story still needs voiced. A teller without a voice is settled under Tellers, not here. */
const needed = (counts: ClipCounts) => counts.outdated + counts.missing;

const AUDIO: Record<string, (counts: ClipCounts) => boolean> = {
  needed: (counts) => needed(counts) > 0,
  ready: (counts) => needed(counts) === 0,
};

/** `clips` has no entry for a story that nobody can tell, or that is archived. */
export function StoryList({
  stories,
  zones,
  clips,
  ai,
}: {
  stories: StorySummary[];
  zones: [name: string, id: number][];
  clips: Record<string, ClipCounts>;
  /** Whether the team worked in may use AI tools. */
  ai: boolean;
}) {
  const params = useSearchParams();
  const place = usePlace();
  const router = useRouter();
  const may = useCan();
  const mayEdit = may("text");
  const mayVoice = ai && may("regenerate");
  // The counts come with the page.
  const batch = useStoryBatch(mayVoice, useCallback(() => router.refresh(), [router]));
  const { data: session } = useSession();
  const [tellers, setTellers] = useState(false);

  // Held here and copied to the address: a field fed from the address loses the caret as it catches up.
  const [q, setQ] = useState(params.get("q") ?? "");
  const teller = params.get("teller") ?? "";
  const audio = params.get("audio") ?? "";
  const archived = params.get("archived") === "1";
  const set = (name: string, value: string) => {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(name, value);
    else next.delete(name);
    window.history.replaceState(null, "", next.size ? `?${next}` : window.location.pathname);
  };

  const zoneNames = new Map(zones.map(([name, id]) => [id, name]));
  const where = (story: StorySummary) => story.places.map((id) => zoneNames.get(id) ?? `Map ${id}`).join(", ") || "Anywhere";
  const needle = q.trim().toLowerCase();
  const listed = stories.filter((story) => (story.archivedAt !== null) === archived);
  const rows = listed.filter(
    (story) =>
      (!teller || story.teller === teller) &&
      (!(audio in AUDIO) || (story.id in clips && AUDIO[audio](clips[story.id]))) &&
      `${story.title} ${story.id} ${where(story)}`.toLowerCase().includes(needle),
  );

  // Of the stories listed, so a filter narrows what is voiced to what is on the page.
  const toVoice = (story: StorySummary) => (story.id in clips ? needed(clips[story.id]) : 0);
  const unvoiced = rows.filter((story) => toVoice(story) > 0);
  const total = unvoiced.reduce((sum, story) => sum + toVoice(story), 0);
  const narrowed = rows.length < listed.length;

  return (
    <div className="bs-wide">
      <div className="grid gap-4 pt-5">
        <label className="cat-q">
          <SearchIcon aria-hidden />
          <input
            type="search"
            aria-label="Search stories"
            placeholder="Search titles, ids and zones…"
            value={q}
            onChange={(event) => {
              setQ(event.target.value);
              set("q", event.target.value);
            }}
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <select className="cat-select w-auto!" aria-label="Who can tell it" value={teller} onChange={(event) => set("teller", event.target.value)}>
            <option value="">Any teller</option>
            {TELLERS.map((each) => (
              <option key={each} value={each}>
                {TELLER_WORDS[each]}
              </option>
            ))}
          </select>
          <select className="cat-select w-auto!" aria-label="Audio" value={audio} onChange={(event) => set("audio", event.target.value)}>
            <option value="">Any audio</option>
            <option value="needed">Needs voicing</option>
            <option value="ready">Nothing to voice</option>
          </select>
          <label className="cat-check">
            <input type="checkbox" checked={archived} onChange={(event) => set("archived", event.target.checked ? "1" : "")} />
            Archived
          </label>
          <span className="ml-auto flex flex-wrap gap-2">
            {mayVoice && total > 0 && (
              <button
                type="button"
                className="bs-btn"
                onClick={() => void batch.ask(`${plural(total, "clip")} of ${unvoiced.length === 1 ? unvoiced[0].title : plural(unvoiced.length, "story", "stories")}`, unvoiced.map((story) => story.id))}
              >
                {narrowed ? "Voice everything listed" : "Voice everything"} ({total.toLocaleString()})
              </button>
            )}
            {isAdmin(session?.user.role) && (
              <button type="button" className="bs-btn" onClick={() => setTellers(true)}>
                Tellers
              </button>
            )}
            {mayEdit && (
              <Link className="bs-btn bs-btn-primary" href="/stories/new">
                New story
              </Link>
            )}
          </span>
        </div>

        {rows.length === 0 ? (
          <p className="text-muted-foreground py-8 text-center text-sm">
            {listed.length > 0 ? "No story matches." : archived ? "No story is archived." : "No stories yet."}
          </p>
        ) : (
          <div className="bs-panel overflow-x-auto!">
            <table className="bs-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Zone</th>
                  <th>Teller</th>
                  <th>Audio</th>
                  <th className="text-right!">Lines</th>
                  {mayVoice && (
                    <th>
                      <span className="sr-only">Voice</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((story) => (
                  <tr key={story.id}>
                    <td>
                      <Link className="font-medium hover:underline" href={storyHref(story.id)}>
                        {story.title}
                      </Link>
                    </td>
                    <td>{where(story)}</td>
                    <td>{TELLER_WORDS[story.teller]}</td>
                    <td>{clips[story.id] && <AudioCount counts={clips[story.id]} />}</td>
                    <td className="bs-num" title={`${story.voicedLines} of them voiced, the rest are emotes`}>
                      {story.lines}
                    </td>
                    {mayVoice && (
                      <td className="text-right!">
                        {toVoice(story) > 0 && (
                          <button
                            type="button"
                            className="bs-btn -my-1.5 whitespace-nowrap"
                            aria-label={`Voice ${story.title}`}
                            onClick={() => void batch.ask(`${plural(toVoice(story), "clip")} of ${story.title}`, [story.id])}
                          >
                            Voice ({toVoice(story)})
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <StoryBatchDialogs batch={batch} />
        {mayVoice && (
          <div className="sticky bottom-4 z-10">
            <RegenerationPanel queue={batch.queue} note={batch.note} onStop={() => void stopQueue(place)} onDismiss={batch.dropNote} />
          </div>
        )}
        {tellers && <TellersDialog onClose={() => setTellers(false)} />}
      </div>
    </div>
  );
}

function AudioCount({ counts }: { counts: ClipCounts }) {
  const { total, ready, outdated } = counts;
  return (
    <StateWord tone={ready === total ? "current" : outdated > 0 ? "stale" : ready > 0 ? "skip" : "missing"}>
      {ready} / {total} ready{outdated > 0 && `, ${outdated} outdated`}
    </StateWord>
  );
}
