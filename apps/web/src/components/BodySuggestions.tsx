"use client";

/** /npcs → Needs review: the bodies players saw NPCs drawn as, for the site admin to decide. */
import { useMemo, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import SearchSelect from "@/components/SearchSelect";
import { useUiText } from "@/components/UiTextProvider";
import { flavorOptionsFor } from "@/lib/contributions/speaker";
import { localeHref, withLang } from "@/lib/lang";
import type { BodyEvidence, BodySuggestion } from "@/lib/npc/suggestions";
import { SEX_GENDER } from "@/lib/npc/npc";
import { fill } from "@/lib/site-text/format";
import { Roster, type RosterData } from "@/lib/voices/roster";

type Decided = "add" | "replace" | "reject";

const answerName = (answer: { race: string | null; gender: string | null; flavor: string | null }) =>
  [answer.race, answer.gender, answer.flavor].filter(Boolean).join("-") || "?";

export default function BodySuggestions({ initial, roster: data }: { initial: BodySuggestion[]; roster: RosterData }) {
  const words = useUiText().npc;
  const roster = useMemo(() => new Roster(data), [data]);
  const [decided, setDecided] = useState<Record<number, Decided>>({});
  if (initial.length === 0) return <p className="text-muted-foreground text-sm">{words.review.nothing}</p>;
  return (
    <div className="bs-rows">
      {initial.map((row) => (
        <Row
          key={row.id}
          row={row}
          flavors={flavorOptionsFor(row.race, row.gender, roster)}
          decided={decided[row.id] ?? null}
          onDecided={(action) => setDecided((all) => ({ ...all, [row.id]: action }))}
        />
      ))}
    </div>
  );
}

function Row({
  row,
  flavors,
  decided,
  onDecided,
}: {
  row: BodySuggestion;
  flavors: readonly string[];
  decided: Decided | null;
  onDecided: (action: Decided) => void;
}) {
  const place = usePlace();
  const words = useUiText().npc;
  const t = words.review;
  const [flavor, setFlavor] = useState(row.flavor);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const decide = async (action: Decided) => {
    setBusy(true);
    setRefusal(null);
    const response = await fetch(withLang(place, "/api/npcs/suggestions"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: row.id, action, flavor, current: row.current }),
    }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { error?: unknown } | null;
    setBusy(false);
    if (!response?.ok) {
      setRefusal(typeof body?.error === "string" ? body.error : words.failed);
      return;
    }
    // No refresh: it would drop the row and move the next one under the pointer.
    onDecided(action);
  };

  const disagrees = row.evidence.some((look) => look.model && look.model.gender !== SEX_GENDER[look.sex]);
  const current = row.bodies.length ? row.bodies : [row.current];
  const done = { add: t.added, replace: t.replaced, reject: t.rejected };

  return (
    <div className="bs-review-row" data-moved={decided ? "" : undefined}>
      <div className="bs-who">
        <div className="bs-who-name">
          <a href={localeHref(place, `/npcs?q=${row.npcId}&client=all&name=all`)} className="hover:underline">
            {row.npcName ?? `#${row.npcId}`}
          </a>
        </div>
        <span className="bs-who-sub">#{row.npcId} · {fill(t.lines, { n: row.lines })}</span>
      </div>

      <div className="min-w-0">
        <p className="bs-label">{t.current}</p>
        {current.map((answer) => (
          <p key={answerName(answer)} className="bs-text">{answerName(answer)}</p>
        ))}
      </div>

      <div className="min-w-0">
        <p className="bs-label">{t.seenAs}</p>
        <p className="bs-text">{answerName(row)}</p>
        <p className="text-muted-foreground text-xs">{words.provenanceHints[row.provenance]}</p>
      </div>

      <div className="bs-actions">
        {decided ? (
          <span className="text-muted-foreground text-sm">{done[decided]}</span>
        ) : (
          <>
            {flavors.length > 0 ? (
              <SearchSelect
                value={flavor}
                options={flavors}
                placeholder={words.flavorPlaceholder}
                clear={words.noFlavor}
                disabled={busy}
                className="w-32"
                onChange={setFlavor}
              />
            ) : null}
            <button type="button" className="bs-btn" disabled={busy} title={t.addTitle} onClick={() => void decide("add")}>
              {t.add}
            </button>
            {row.bodies.length === 0 ? (
              <button type="button" className="bs-btn" disabled={busy} title={t.replaceTitle} onClick={() => void decide("replace")}>
                {t.replace}
              </button>
            ) : null}
            <button type="button" className="bs-btn bs-btn-text" disabled={busy} title={t.rejectTitle} onClick={() => void decide("reject")}>
              {t.reject}
            </button>
          </>
        )}
        {refusal ? <p className="bs-refusal">{refusal}</p> : null}
      </div>

      <div className="bs-meta">
        {disagrees ? <span className="text-amber-600 dark:text-amber-400">{t.disagrees}</span> : null}
        {row.evidence.map((look) => (
          <Evidence key={`${look.modelFileId}:${look.sex}`} look={look} />
        ))}
      </div>
    </div>
  );
}

function Evidence({ look }: { look: BodyEvidence }) {
  const words = useUiText().npc;
  const t = words.review;
  const model = look.modelFileId === null
    ? t.noModel
    : fill(look.model ? t.model : t.unknownModel, {
        id: look.modelFileId,
        body: look.model ? `${look.model.race}-${look.model.gender}` : "",
      });
  return (
    <span>
      {[
        model,
        fill(t.reportedSex, { sex: look.sex === 2 ? words.man : words.woman }),
        look.displayIds.length ? fill(t.displays, { ids: look.displayIds.join(", ") }) : null,
        fill(t.sightings, { n: look.sightings }),
        look.locales.join(", "),
        look.builds.join(", "),
      ].filter(Boolean).join(" · ")}
    </span>
  );
}
