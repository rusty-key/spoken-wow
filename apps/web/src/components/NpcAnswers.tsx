"use client";

/**
 * Who speaks a quests contribution, and the admin's answers to it: accepting a new line and
 * keeping a correction as another wording both need a speaker.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { STAGE_LABELS } from "@/components/contribution-chips";
import { useLang, usePlace } from "@/components/LangProvider";
import { LiteButton } from "@/components/LiteControls";
import SpeakerCell, { ProvenanceBadge, type SpeakerAnswer } from "@/components/SpeakerCell";
import { useUiText } from "@/components/UiTextProvider";
import { flavorOptionsFor, summaryFromResolution } from "@/lib/contributions/speaker";
// `import type`: triage.ts is server-only (it pulls in corpus.ts).
import type { QuestStage } from "@/lib/contributions/query";
import type { NpcConflictOption, NpcSummary } from "@/lib/contributions/triage";
import { localeHref, type Place, withLang } from "@/lib/lang";
// From npc.ts, not npc/store.ts: store.ts imports @/lib/db, and pulling NPC_ROW_KINDS
// (values, not just types) out of it would drag Postgres's own node built-ins into this bundle.
import { NPC_ROW_KINDS, type NpcKind, type NpcRowKind } from "@/lib/npc/npc";
import type { NpcResolution } from "@/lib/npc/store";
import { fill } from "@/lib/site-text/format";
import type { Roster } from "@/lib/voices/roster";
import { wowheadEntityUrl, wowheadQuestUrl } from "@/lib/wowhead";

export type NpcNaming = { npcKind: NpcRowKind; npcId: number; npcName: string };

/** Kept apart from npcOf and busyId so a memoised row is not redrawn by another row's answer. */
export type NpcActions = {
  overrideNpc: (contributionId: number, npc: NpcSummary, answer: SpeakerAnswer) => Promise<void>;
  pickConflict: (contributionId: number, npc: NpcSummary, option: NpcConflictOption) => Promise<void>;
  nameNpc: (contributionId: number, answer: NpcNaming) => Promise<void>;
};

export type NpcAnswers = {
  /** The row's NPC with this session's answers over the server's. */
  npcOf: (contributionId: number, npc: NpcSummary | null) => NpcSummary | null;
  busyId: number | null;
  actions: NpcActions;
};

/**
 * `onRefusal` shows a refused answer under its row, in the route's own words where it gave
 * some, and clears it (null) once an answer lands.
 */
export function useNpcAnswers(roster: Roster, onRefusal: (contributionId: number, message: string | null) => void): NpcAnswers {
  const router = useRouter();
  const place = usePlace();
  const t = useUiText();
  const refused = useCallback(
    (contributionId: number, error?: unknown) =>
      onRefusal(contributionId, typeof error === "string" ? error : t.contributions.failed),
    [onRefusal, t.contributions.failed],
  );

  /**
   * Saved answers over the server's rows, since a save navigates nowhere. Keyed by NPC, as the
   * write is, so one answer shows on every row that NPC speaks; a kind-less row has no NPC key
   * yet and keeps its answer under its contribution id.
   */
  const [npcOverrides, setNpcOverrides] = useState<Record<string, NpcSummary>>({});
  const [busyId, setBusyId] = useState<number | null>(null);

  const npcOf = useCallback(
    (contributionId: number, npc: NpcSummary | null): NpcSummary | null => {
      const override =
        (npc?.npcKind ? npcOverrides[overrideKey(npc.npcKind, npc.npcId)] : undefined) ??
        npcOverrides[contributionKey(contributionId)];
      // An override is the shared resolution, named in English; the row keeps the name its own
      // envelope gave, in its own locale.
      return override ? { ...override, npcName: npc?.npcName ?? override.npcName } : npc;
    },
    [npcOverrides],
  );

  const overrideNpc = useCallback(
    async (
      contributionId: number,
      npc: NpcSummary,
      // Partial: a key left out (not sent as "") keeps the row's value, so the "client" state
      // saves only a flavor. `npcKind` is set only for a kind-less row, which has none to keep.
      answer: SpeakerAnswer,
    ) => {
      setBusyId(contributionId);
      const response = await fetch(withLang(place, `/api/contributions/npc`), {
        method: "POST",
        headers: { "content-type": "application/json" },
        // `??`, not a spread: SpeakerCell sends `npcKind: undefined` for a row that has a kind,
        // and a spread would drop it from the JSON, which the route refuses as "unknown kind".
        body: JSON.stringify({ ...answer, npcId: npc.npcId, npcKind: answer.npcKind ?? npc.npcKind }),
      }).catch(() => null);
      setBusyId(null);

      const body = (await response?.json().catch(() => null)) as { resolution?: NpcResolution; error?: unknown } | null;
      if (!response?.ok || !body?.resolution) {
        refused(contributionId, body?.error);
        return;
      }
      onRefusal(contributionId, null);
      const { resolution } = body;
      // A kind-less row's moderator just said which kind it is: record that on the contribution
      // too, so a later answer for the other kind under the same id can never turn this row
      // into a conflict.
      if (npc.npcKind === null && answer.npcKind) {
        await recordKind(place, contributionId, answer.npcKind);
      }
      const summary = summaryFromResolution(resolution, roster);
      setNpcOverrides((current) => ({
        ...current,
        [contributionKey(contributionId)]: summary,
        [overrideKey(resolution.npcKind, resolution.npcId)]: summary,
      }));
      // The waiting reasons and their counts are the server's: read them again.
      router.refresh();
    },
    [roster, place, router, refused, onRefusal],
  );

  /**
   * A conflict settled: the moderator picked which of the answers on file this contribution's
   * NPC is. Recorded on the contribution (api/contributions/kind), then shown as that answer.
   */
  const pickConflict = useCallback(
    async (contributionId: number, npc: NpcSummary, option: NpcConflictOption) => {
      setBusyId(contributionId);
      // Conflicts are between a creature and a gameobject: getResolutionsById reads no items.
      const ok = await recordKind(place, contributionId, option.npcKind as NpcKind);
      setBusyId(null);
      if (!ok) {
        refused(contributionId);
        return;
      }
      onRefusal(contributionId, null);
      setNpcOverrides((current) => ({
        ...current,
        [contributionKey(contributionId)]: {
          ...npc,
          npcKind: option.npcKind,
          race: option.race,
          gender: option.gender,
          flavor: option.flavor,
          provenance: option.provenance,
          confirmed: option.provenance === "corpus" || option.provenance === "display" || option.provenance === "moderator",
          doubtful: option.doubtful,
          flavorOptions: flavorOptionsFor(option.race, option.gender, roster),
          conflict: [],
        },
      }));
      router.refresh();
    },
    [roster, place, router, refused, onRefusal],
  );

  /**
   * A quest row whose envelope named no NPC, given one by hand. When resolving it fails the
   * answer is still recorded, and the page resolves it on its next render.
   */
  const nameNpc = useCallback(
    async (contributionId: number, answer: NpcNaming) => {
      setBusyId(contributionId);
      const response = await fetch(withLang(place, "/api/contributions/npc-identity"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: contributionId, ...answer }),
      }).catch(() => null);
      setBusyId(null);

      const body = (await response?.json().catch(() => null)) as
        | { resolution?: NpcResolution | null; error?: unknown }
        | null;
      if (!response?.ok) {
        refused(contributionId, body?.error);
        return;
      }
      onRefusal(contributionId, null);
      if (!body?.resolution) {
        router.refresh();
        return;
      }
      const summary = summaryFromResolution(body.resolution, roster);
      setNpcOverrides((current) => ({ ...current, [contributionKey(contributionId)]: summary }));
    },
    [roster, place, router, refused, onRefusal],
  );

  const actions = useMemo(() => ({ overrideNpc, pickConflict, nameNpc }), [overrideNpc, pickConflict, nameNpc]);
  return { npcOf, busyId, actions };
}

/**
 * A quests row's speaker column: the NPC its envelope (or an admin) named and the voice it
 * resolves to, or the form that names one. `questLine` is where the row was read, under the name.
 */
export function WhoSpeaks({
  contributionId,
  npc,
  questLine,
  roster,
  canAnswer,
  busy,
  actions,
}: {
  contributionId: number;
  /** Already through answers.npcOf. */
  npc: NpcSummary | null;
  questLine: ReactNode;
  roster: Roster;
  canAnswer: boolean;
  busy: boolean;
  actions: NpcActions;
}) {
  const t = useUiText();
  const lang = useLang();
  const place = usePlace();
  if (!npc) {
    return (
      <div className="flex flex-col gap-1">
        {questLine}
        {canAnswer ? (
          <MissingNpcForm busy={busy} onSave={(answer) => void actions.nameNpc(contributionId, answer)} />
        ) : (
          <span className="bs-who-sub">{t.contributions.noNpcNamed}</span>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-w-0 items-baseline gap-1">
        <a
          href={localeHref(place, `/quests?q=${npc.npcId}&filter=npc&client=all`)}
          className="bs-who-name truncate hover:underline"
          title={npc.npcName ?? undefined}
        >
          {npc.npcName ?? "unnamed"}
        </a>
        <a
          href={wowheadEntityUrl(lang, npc.npcKind ?? "creature", npc.npcId)}
          target="_blank"
          rel="noreferrer"
          className="bs-who-sub shrink-0 text-xs hover:underline"
        >
          #{npc.npcId} wh↗
        </a>
      </div>
      {questLine}
      {npc.conflict.length > 0 ? (
        canAnswer ? (
          <NpcConflict npc={npc} busy={busy} onPick={(option) => void actions.pickConflict(contributionId, npc, option)} />
        ) : (
          <span className="bs-who-sub">{t.contributions.npcUnclear}</span>
        )
      ) : (
        <SpeakerCell
          npc={npc}
          roster={roster}
          readOnly={!canAnswer}
          busy={busy}
          onSave={(answer) => void actions.overrideNpc(contributionId, npc, answer)}
        />
      )}
    </div>
  );
}

/** Which quest and panel a quests row was read off, or that it is gossip. */
export function QuestLine({ quest }: { quest: { title: string; questId: number; stage: QuestStage | null } | "gossip" | null }) {
  const lang = useLang();
  if (quest === null) return null;
  if (quest === "gossip") return <span className="bs-who-sub">{STAGE_LABELS.gossip}</span>;
  return (
    <span className="bs-who-sub">
      {quest.title}{" "}
      <a href={wowheadQuestUrl(lang, quest.questId)} target="_blank" rel="noreferrer" className="hover:underline">
        #{quest.questId}
      </a>
      {quest.stage ? ` · ${STAGE_LABELS[quest.stage]}` : null}
    </span>
  );
}

/** Record a kind-less contribution's NPC kind (api/contributions/kind). True when it landed. */
async function recordKind(place: Place, contributionId: number, npcKind: NpcKind): Promise<boolean> {
  const response = await fetch(withLang(place, "/api/contributions/kind"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: contributionId, npcKind }),
  }).catch(() => null);
  return Boolean(response?.ok);
}

/**
 * The NPC column of a quest row that names no NPC: kind, id and name, the last two required --
 * an id with no name, or a name with no id, is not an answer (migration 0048's check).
 */
function MissingNpcForm({ busy, onSave }: { busy: boolean; onSave: (answer: NpcNaming) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <SpeakerSearch busy={busy} onPick={onSave} />
      <ManualNpcForm busy={busy} onSave={onSave} />
    </div>
  );
}

/** Waits this long after the last keystroke, so typing a name is one request, not one per letter. */
const SEARCH_DELAY_MS = 250;

/**
 * The corpus's creatures, objects and items by name or id. Picking one carries its kind, which
 * is easy to get wrong by hand: an object's id typed as a creature names some other NPC.
 */
function SpeakerSearch({ busy, onPick }: { busy: boolean; onPick: (answer: NpcNaming) => void }) {
  const t = useUiText();
  const place = usePlace();
  const [q, setQ] = useState("");
  const [matches, setMatches] = useState<NpcNaming[] | null>(null);

  useEffect(() => {
    const text = q.trim();
    if (!text) {
      setMatches(null);
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      const response = await fetch(withLang(place, `/api/contributions/npc-search?q=${encodeURIComponent(text)}`)).catch(() => null);
      const body = (await response?.json().catch(() => null)) as { matches?: NpcNaming[] } | null;
      if (live) setMatches(response?.ok ? (body?.matches ?? []) : []);
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, place]);

  return (
    <div className="flex flex-col gap-1">
      <input
        type="search"
        placeholder={t.contributions.findSpeaker}
        value={q}
        onChange={(event) => setQ(event.target.value)}
        className="h-7 w-56 rounded border bg-transparent px-1.5 text-xs"
      />
      {matches?.length === 0 ? <span className="bs-who-sub">{t.contributions.noSpeakerFound}</span> : null}
      {matches?.length ? (
        <ul className="flex flex-col">
          {matches.map((match) => (
            <li key={`${match.npcKind}:${match.npcId}`}>
              <button
                type="button"
                disabled={busy}
                className="hover:bg-muted w-full rounded px-1 text-left text-xs"
                onClick={() => onPick(match)}
              >
                {match.npcName} <span className="text-muted-foreground">{match.npcKind} #{match.npcId}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** For a speaker the corpus does not name: kind, id and name typed by hand. */
function ManualNpcForm({ busy, onSave }: { busy: boolean; onSave: (answer: NpcNaming) => void }) {
  const t = useUiText();
  const [npcKind, setNpcKind] = useState<NpcRowKind>("creature");
  const [npcId, setNpcId] = useState("");
  const [npcName, setNpcName] = useState("");
  const valid = /^\d+$/.test(npcId.trim()) && npcName.trim() !== "";

  return (
    <form
      className="flex flex-wrap items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSave({ npcKind, npcId: Number(npcId.trim()), npcName });
      }}
    >
      <select
        value={npcKind}
        onChange={(event) => setNpcKind(event.target.value as NpcRowKind)}
        className="h-7 rounded border bg-transparent text-xs"
      >
        {NPC_ROW_KINDS.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <input
        required
        inputMode="numeric"
        pattern="\d+"
        placeholder={t.contributions.id}
        value={npcId}
        onChange={(event) => setNpcId(event.target.value)}
        className="h-7 w-20 rounded border bg-transparent px-1.5 text-xs"
      />
      <input
        required
        placeholder={t.contributions.name}
        value={npcName}
        onChange={(event) => setNpcName(event.target.value)}
        className="h-7 w-32 rounded border bg-transparent px-1.5 text-xs"
      />
      <LiteButton type="submit" variant="outline" className="h-7 px-2 text-xs" disabled={busy || !valid}>
        Add
      </LiteButton>
    </form>
  );
}

/**
 * A kind-less row whose id has disagreeing answers on file -- one as a creature, another as a
 * gameobject. Each is shown with where it came from; the moderator picks the one this
 * contribution meant, and nothing is used until they do.
 */
function NpcConflict({
  npc,
  busy,
  onPick,
}: {
  npc: NpcSummary;
  busy: boolean;
  onPick: (option: NpcConflictOption) => void;
}) {
  const t = useUiText();
  return (
    <div className="flex flex-col gap-1">
      <p className="text-destructive">
        {fill(t.contributions.conflictingAnswers, { id: npc.npcId })}
      </p>
      {npc.conflict.map((option) => (
        <div key={option.npcKind} className="flex items-center gap-2">
          <span>
            {option.npcKind}:{" "}
            {[option.race, option.gender, option.flavor].filter(Boolean).join("-") ||
              t.contributions.noRace}
          </span>
          <ProvenanceBadge provenance={option.provenance} />
          <LiteButton
            variant="outline"
            className="h-6 px-2 text-xs"
            disabled={busy}
            onClick={() => onPick(option)}
          >
            {t.contributions.thisOne}
          </LiteButton>
        </div>
      ))}
    </div>
  );
}

/** npcOverrides' key for an NPC's own answer, shared by every row that NPC speaks. */
function overrideKey(npcKind: NpcRowKind, npcId: number): string {
  return `npc:${npcKind}:${npcId}`;
}

/** npcOverrides' key for one contribution's own answer, for a row with no NPC key yet. */
function contributionKey(contributionId: number): string {
  return `contribution:${contributionId}`;
}
