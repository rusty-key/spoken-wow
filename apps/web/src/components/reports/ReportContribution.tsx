"use client";

/**
 * A report's text as the contributions page would show it (lib/reports/contribute.ts): a
 * contribution where the corpus lacks the moment, a correction -- the moment's wordings and the
 * player's text, their differences marked -- where it speaks other text, and nothing to accept
 * where it already speaks this.
 *
 * The accepts are the matching tab's own: a contribution's Accept, or a correction's Accept (a
 * fix of the wording picked, the closest until another is) and Accept as new line (another
 * wording beside them). Each stores the text as a contribution, and the report is answered
 * Fixed with it. A fix refused only for the player tokens it drops offers the corrections tab's
 * Accept without them, for a line that has them where the game prints words of its own.
 */
import Link from "@/components/LocaleLink";
import { useEffect, useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";

import { Marked } from "@/components/CorrectionTable";
import { LiteButton } from "@/components/LiteControls";
import { wordDiff } from "@/lib/contributions/compare";
import { needsSide, sideWord } from "@/lib/contributions/gender";
import { explorerHref } from "@/lib/links";
import type { WordingPick } from "@/lib/contributions/correction";
import type { CorrectionAccept, ReportContribution as Answer } from "@/lib/reports/contribute";
import { contributeReport, reportContribution } from "@/lib/reports/client";
import type { Report } from "@/lib/reports/reports";
import { usePlace } from "@/components/LangProvider";
import { cn } from "@/lib/utils";

export default function ReportContribution({
  report,
  onFixed,
}: {
  report: Report;
  onFixed: (report: Report) => void;
}) {
  const ui = useUiText();
  const t = ui.reports;
  const place = usePlace();
  const [answer, setAnswer] = useState<Answer | { error: string } | null>(null);
  /** The wording a correction is set against, where one other than the closest was picked. */
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  /** Why the last accept was refused, and the fix to send again without the tokens it would drop. */
  const [refusal, setRefusal] = useState<{ message: string; retry?: { pick: WordingPick; drops: string[] } } | null>(
    null,
  );

  useEffect(() => {
    let live = true;
    void reportContribution(place, report.id).then((next) => live && setAnswer(next));
    return () => {
      live = false;
    };
  }, [place, report.id]);

  if (!answer) return <p className="text-muted-foreground mt-2">{t.comparing}</p>;
  if ("error" in answer) return <p className="text-muted-foreground mt-2">{answer.error}</p>;

  async function accept(how: CorrectionAccept) {
    setBusy(true);
    const outcome = await contributeReport(place, report.id, how);
    setBusy(false);
    if ("error" in outcome) {
      const pick = "as" in how ? undefined : how.pick;
      const retry = pick && outcome.dropped.length > 0 ? { pick, drops: outcome.dropped } : undefined;
      setRefusal({ message: outcome.error, retry });
      return;
    }
    setRefusal(null);
    setDone(true);
    const { id, status } = outcome.contribution;
    setAnswer((current) => (current && !("error" in current) ? { ...current, stored: { id, status } } : current));
    onFixed(outcome.report);
  }

  const { state, stored } = answer;
  // A text accepted before may have been replaced since, so a correction can be accepted again.
  const settled = done || (state.kind === "missing" && stored?.status === "accepted");
  const chosen = state.kind === "changed" ? (picked ?? state.closest) : 0;
  const wording = state.kind === "changed" ? state.wordings[chosen] : null;
  const diff = wording ? wordDiff(wording.before, answer.text) : null;
  const sideless = state.kind === "changed" && picked === null && needsSide(state.wordings, chosen, answer.text);
  // Only for the wording on show: the tokens a fix drops depend on which one it replaces.
  const retry =
    refusal?.retry && wording && refusal.retry.pick.lineId === wording.lineId && refusal.retry.pick.variant === wording.variant
      ? refusal.retry
      : undefined;

  return (
    <div className="mt-2 flex flex-col gap-2 rounded border p-2">
      <p className="text-muted-foreground font-medium">
        {state.kind === "missing"
          ? t.asContribution
          : state.kind === "changed"
            ? t.asCorrection
            : t.nothingToContribute}
        {stored ? ` ${fill(t.storedAs, { id: stored.id, status: stored.status })}` : null}
      </p>

      {diff && state.kind === "changed" ? (
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-muted-foreground text-xs">
              {sideless ? ui.corrections.pickSide : t.lineSpeaks}
              {state.wordings.length === 1 && wording && sideWord(ui, answer.locale, wording.lineId) ? <> · {sideWord(ui, answer.locale, wording.lineId)}</> : null}
            </p>
            {state.wordings.length > 1 ? (
              <ul className="space-y-2">
                {state.wordings.map((line, index) => (
                  <li
                    key={`${line.lineId}|${line.variant}`}
                    className={cn("border-l-2 pl-2", index === chosen && !sideless ? "border-red-500/60" : "border-transparent")}
                  >
                    {sideWord(ui, answer.locale, line.lineId) ? <p className="text-muted-foreground text-xs">{sideWord(ui, answer.locale, line.lineId)}</p> : null}
                    {index === chosen && !sideless ? (
                      <Marked parts={diff.before} tone="removed" />
                    ) : (
                      <button
                        type="button"
                        title={t.setAgainst}
                        className="text-muted-foreground hover:text-foreground text-left whitespace-pre-wrap"
                        onClick={() => setPicked(index)}
                      >
                        {line.before}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <Marked parts={diff.before} tone="removed" />
            )}
          </div>
          <div>
            <p className="text-muted-foreground text-xs">{t.playerSaw}</p>
            <Marked parts={diff.after} tone="added" />
          </div>
        </div>
      ) : null}

      {state.kind !== "known" ? (
        <div className="flex items-center gap-1">
          {wording ? (
            <Link
              href={explorerHref(report.source, wording.lineId)}
              className="border-border bg-background hover:bg-muted inline-flex h-7 items-center rounded-md border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
            >
              {report.source === "readables" ? t.editPage : t.editLine}
            </Link>
          ) : null}
          {settled ? null : (
            <>
              <LiteButton
                variant="accept"
                disabled={busy || sideless}
                title={sideless ? ui.corrections.pickSide : wording ? t.takeAsText : t.addAsLine}
                onClick={() => void accept(wording ? { pick: { lineId: wording.lineId, variant: wording.variant } } : {})}
              >
                {t.accept}
              </LiteButton>
              {retry ? (
                <LiteButton
                  variant="accept"
                  disabled={busy}
                  title={fill(ui.corrections.acceptWithoutHow, { tokens: retry.drops.join(", ") })}
                  onClick={() => void accept({ pick: retry.pick, drops: retry.drops })}
                >
                  {fill(ui.corrections.acceptWithout, { tokens: retry.drops.join(", ") })}
                </LiteButton>
              ) : null}
              {wording && report.source === "quests" ? (
                <LiteButton
                  variant="accept"
                  disabled={busy}
                  title={t.keepCorpusAdd}
                  onClick={() => void accept({ as: "wording" })}
                >
                  {t.acceptAsNewLine}
                </LiteButton>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {refusal ? <p className="text-destructive">{refusal.message}</p> : null}
    </div>
  );
}
