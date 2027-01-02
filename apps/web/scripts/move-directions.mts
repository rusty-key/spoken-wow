/**
 * What moving every direction out of the originals would do. It reports and never writes.
 *
 *   cd apps/web
 *   DATABASE_URL=postgres://... npx tsx --conditions=react-server scripts/move-directions.mts [--out=<file.json>]
 *
 * For each line it gives the new original and each team's override, and for each live recording its
 * new words and times. It then asks, with the site's own staleness check, whether any recording's
 * state would change. DATABASE_URL is required and never read from .env; the session is read-only.
 */
process.env.PGOPTIONS = `${process.env.PGOPTIONS ?? ""} -c default_transaction_read_only=on`;
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is unset -- say which database to read.");
  process.exit(1);
}

const { writeFile } = await import("node:fs/promises");
const { textFaults } = await import("../../../pipelines/lib/original-check.mjs");
const { directions } = await import("../../../pipelines/lib/original-text.mjs");
const { audioRelPath } = await import("@/lib/audio");
const { closeDb, db } = await import("@/lib/db");
const { spokenHash } = await import("@/lib/generation/spoken-hash");
const { loadLanguages } = await import("@/lib/languages/catalogue");
const { planMove, repairShown } = await import("@/lib/original-repair");
const { momentOf } = await import("@/lib/contributions/naming");
const { overrideOf } = await import("@/lib/quests/override");
const { corpus } = await import("@/lib/quests/catalogue");
const { staleInputs, staleWith } = await import("@/lib/quests/staleness");
const { gameTextsOf } = await import("@/lib/quests/text");
const { pageGameTexts } = await import("@/lib/readables/text");
const { asTeam } = await import("@/lib/teams/acting");
const { overrideSpokenHashes } = await import("@/lib/text-overrides/spoken");
type Lang = import("@/lib/lang").Lang;
type TeamId = import("@/lib/teams/store").TeamId;
type Override = import("@/lib/quests/override").LineOverride;
type Faults = { id: string; found: string[] }[];

const out = process.argv.find((arg) => arg.startsWith("--out="))?.slice("--out=".length);
// A team's language speaks its tokens with words its row holds.
await loadLanguages();
const client = await db().connect();
// Every team's rows: the site reads one team's at a time.
await client.query(`reset role`);
const rows = async <T,>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[];
const ask = async (sql: string) => (await client.query({ text: sql, rowMode: "array" })).rows.map(([value]: string[]) => value);

const TEXTS = {
  quests: `select "lineId", "text", "playerGender", "variant", "fileName" from "quest_line" where "lang" = $1 and "isCurrent" and "lineId" = any($2::text[])`,
  readables: `select "lineId", "text", null as "playerGender" from "book_line" where "lang" = $1 and "isCurrent" and "lineId" = any($2::text[])`,
  places: `select "lineId", "full" as "text", null as "playerGender" from "lore_line" where "lang" = $1 and "isCurrent" and "lineId" = any($2::text[])`,
  bosses: `select 'boss:' || b."map" || ':' || b."key" as "lineId", l."text", null as "playerGender" from "boss_line" l join "boss" b on b."id" = l."bossId"
            where l."lang" = $1 and l."isCurrent" and 'boss:' || b."map" || ':' || b."key" = any($2::text[])`,
} as const;
type Section = keyof typeof TEXTS;
type Original = { lineId: string; text: string; playerGender: "m" | "f" | null; variant?: number; fileName?: string };
type Take = {
  id: string; teamId: TeamId; team: string; file: string; lineId: string; version: number; spokenHash: string | null;
  provider: "elevenlabs" | "fish" | "import" | "voicestudio"; modelId: string | null; voice: string | null; narratorVoice: string | null;
  voiceId: string | null; createdAt: Date; shownText: string | null; wordTimes: number[] | null;
};

const FOLDERS = { q: "quests", g: "gossip", f: "followup" };
const langs = (await rows<{ code: Lang }>(`select "code" from "language" where "code" !~ '^xq' order by 1`)).map((row) => row.code);
const report: Record<string, unknown>[] = [];
const sum = { lines: 0, written: 0, marked: 0, left: 0, takes: 0, retimed: 0, untimed: 0, wrongCount: 0, checked: 0, changed: 0 };
const started = Date.now();
let done = 0;
for (const section of Object.keys(TEXTS) as Section[]) {
  for (const lang of langs) {
    done++;
    const faults = ((await textFaults(ask, { section, lang })) as Faults).filter(({ found }) => found.some((f) => !f.startsWith("$") && !f.startsWith("|")));
    const live = await rows<Take>(
      `select t.*, m."slug" as "team" from "take" t join "team" m on m."id" = t."teamId"
        where t."source" = $1 and t."lang" = $2 and t."isCurrent" and m."kind" = 'ai' and m."game" = 'classic'`,
      [section, lang],
    );
    const cued = live.filter((take) => take.shownText && directions(take.shownText).length > 0);
    if (faults.length === 0 && cued.length === 0) continue;
    const eta = Math.round(((Date.now() - started) / done) * (langs.length * 4 - done) / 1000);
    console.log(`[${done}/${langs.length * 4}, about ${eta}s left] ${section} ${lang}: ${faults.length} lines, ${cued.length} recordings with a cue in their words`);

    const game = async (lineId: string, variant = 0) =>
      section === "quests" ? gameTextsOf(client, "classic", { moment: momentOf(lineId.replace(/~.*$/, "")), variant, lang })
        : section === "readables" ? pageGameTexts(client, "classic", lineId, lang) : [];
    const found = await rows<Original>(TEXTS[section], [lang, [...new Set(faults.map((f) => f.id))]]);
    const originals = new Map(found.map((row) => [row.lineId, row]));
    const teams = new Map(live.map((take) => [take.teamId, take.team]));
    const overrides = new Map<string, Map<string, { text: string; originalHash: string | null }>>();
    for (const row of await rows<{ teamId: string; key: string; text: string; originalHash: string | null }>(
      section === "quests"
        ? `select "teamId", "file" as "key", "text", "originalHash" from "line_override" where "lang" = $1`
        : `select "teamId", "lineId" as "key", "text", "originalHash" from "text_override" where "lang" = $1 and "source" = '${section}'`,
      [lang],
    )) {
      if (!overrides.has(row.teamId)) overrides.set(row.teamId, new Map());
      overrides.get(row.teamId)!.set(row.key, row);
    }

    const lines = section === "quests" ? (await corpus(lang)).lines : [];
    const index = new Map(lines.map((line) => [audioRelPath(line), line]));
    const after = new Map(index);
    const planned = new Map<string, Map<string, Override>>();
    for (const team of teams.keys()) {
      planned.set(team, new Map([...(overrides.get(team) ?? [])].map(([key, o]) => [key, { ...o, file: key, lineId: key, updatedAt: "", updatedBy: null }])));
    }

    for (const row of found) {
      const id = row.lineId;
      const says = await game(id, row.variant);
      if (directions(row.text, says as string[]).length === 0) continue;
      const files = section === "quests" ? [...index].filter(([, line]) => line.lineId.replace(/~.*$/, "") === id) : [];
      // An override of a line's own file is every voice's, and the line may have voices alone.
      const key = section === "quests" ? `${FOLDERS[id[0] as keyof typeof FOLDERS]}/${row.fileName}.mp3` : id;
      // Two texts of one line share its files, which speak the first: an override of the other's
      // words would change what they say.
      const voiced = section !== "quests" || files[0]?.[1].variant === row.variant;
      sum.lines++;
      let words = planMove(row.text, row.playerGender, says, []).words;
      const steps: (ReturnType<typeof planMove>["overrides"][number] & { key: string })[] = [];
      for (const at of voiced ? [...new Set([key, ...files.map(([file]) => file)])] : []) {
        const theirs = [...teams.keys()].map((team) => ({ team, override: overrides.get(team)?.get(at) ?? null }));
        const plan = planMove(row.text, row.playerGender, says, at === key ? theirs : theirs.filter((t) => t.override));
        words = plan.words;
        steps.push(...plan.overrides.map((step) => ({ ...step, key: at })));
      }
      for (const step of steps) {
        sum[step.step === "write" ? "written" : step.step === "mark" ? "marked" : "left"]++;
        planned.get(step.team)!.set(step.key, { file: step.key, lineId: id, text: step.text, originalHash: step.originalHash, updatedAt: "", updatedBy: null });
      }
      for (const [file, line] of files) if (line.variant === row.variant) after.set(file, { ...line, text: words });
      report.push({
        section, lang, line: id, variant: row.variant, before: row.text, after: words,
        overrides: steps.map((step) => ({ ...step, team: teams.get(step.team as TeamId) })),
      });
    }

    for (const take of cued) {
      const said = repairShown(take.shownText!, take.wordTimes, await game(take.lineId));
      if (said.text === take.shownText) continue;
      sum.takes++;
      if (said.times) sum.retimed++;
      else sum.untimed++;
      if (said.times && said.times.length !== said.text.split(/\s+/).filter(Boolean).length) sum.wrongCount++;
      report.push({ section, lang, take: take.id, team: take.team, file: take.file, before: take.shownText, after: said.text, times: take.wordTimes, newTimes: said.times });
    }

    const moved = new Set(faults.map((fault) => fault.id));
    for (const [team, slug] of teams) {
      const theirs = live.filter((take) => take.teamId === team && moved.has(take.lineId.replace(/~.*$/, "")));
      if (theirs.length === 0) continue;
      await asTeam(lang, team, async () => {
        const changed: string[] = [];
        if (section === "quests") {
          const now = new Map([...(overrides.get(team) ?? [])].map(([file, o]) => [file, { ...o, file, lineId: "", updatedAt: "", updatedBy: null }]));
          const inputs = await staleInputs(lang);
          const before = await staleWith(theirs, lang, now, index, inputs);
          const later = await staleWith(theirs, lang, planned.get(team)!, after, inputs);
          changed.push(...theirs.map((take) => take.file).filter((file) => before.has(file) !== later.has(file)));
          for (const [file, line] of after) {
            if (!moved.has(line.lineId.replace(/~.*$/, ""))) continue;
            const mine = overrideOf(planned.get(team)!, file);
            const was = overrideOf(now, file);
            const flagged = (o: Override | undefined, text: string) => Boolean(o?.originalHash) && o!.originalHash !== spokenHash(text);
            if (flagged(mine, line.text) !== flagged(was, index.get(file)!.text)) changed.push(`flag ${file}`);
          }
        } else {
          for (const take of theirs) {
            const was = overrides.get(team)?.get(take.lineId)?.text ?? originals.get(take.lineId)!.text;
            const will = planned.get(team)!.get(take.lineId)!.text;
            const [a, b] = await Promise.all([was, will].map((text) => overrideSpokenHashes(section, lang, take.lineId, text)));
            if (a.includes(take.spokenHash ?? "") !== b.includes(take.spokenHash ?? "")) changed.push(take.file);
          }
        }
        sum.checked += theirs.length;
        sum.changed += changed.length;
        if (changed.length) console.error(`  ${slug}: ${changed.length} would change state, e.g. ${changed.slice(0, 5).join(", ")}`);
      });
    }
  }
}
console.log(`${sum.lines} originals lose their directions`);
console.log(`  overrides: ${sum.written} written, ${sum.marked} marked as seen, ${sum.left} left as they are`);
console.log(`${sum.takes} recordings get new words: ${sum.retimed} with their times, ${sum.untimed} that have none that fit; ${sum.wrongCount} with a wrong count`);
console.log(`${sum.checked} live recordings of those lines checked: ${sum.changed} would change state`);
if (out) await writeFile(out, `${JSON.stringify(report, null, 1)}\n`);
console.log("nothing was written to the database");
client.release();
await closeDb();
