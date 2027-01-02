/**
 * Moves every direction out of the originals and into the teams' overrides, with the words saved on
 * their recordings. Without --apply or --undo it reports and its session cannot write.
 *
 *   cd apps/web
 *   DATABASE_URL=postgres://... npx tsx --conditions=react-server scripts/move-directions.mts [--out=<file.json>]
 *     --apply=<section>:<lang> --undo-to=<new file.json>   writes that one group, in one transaction
 *     --undo=<file.json>                                   puts back what an --apply wrote
 *
 * `make web-move-directions` runs it on production.
 *
 * For each line it gives the new original and each team's override, and for each live recording its
 * new words and times. It then asks, with the site's own staleness check, whether any recording's
 * state would change, and --apply refuses when one would. DATABASE_URL is required and never read
 * from .env.
 */
const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const stop = (why: string): never => {
  console.error(why);
  process.exit(1);
};
const unknown = process.argv.slice(2).find((arg) => !/^--(out|apply|undo-to|undo)=./.test(arg));
if (unknown) stop(`${unknown} is not an option`);
const [out, apply, undoTo, undo] = ["out", "apply", "undo-to", "undo"].map(option);
if (apply && !/^(quests|readables|places):[a-z]{2}[A-Z]{2}$/.test(apply)) stop("--apply takes <section>:<lang>, e.g. quests:itIT");
if (Boolean(apply) !== Boolean(undoTo)) stop("--apply and --undo-to go together");
if (undo && (apply || out)) stop("--undo goes alone");
if (!process.env.DATABASE_URL) stop("DATABASE_URL is unset -- say which database to use.");
// In the URL, because the pool's own options would win over PGOPTIONS.
const url = new URL(process.env.DATABASE_URL!);
url.searchParams.set("options", "-c jit=off -c default_transaction_read_only=on");
process.env.DATABASE_URL = url.toString();

const { readFile, writeFile } = await import("node:fs/promises");
const { gameTextsSql, textFaults } = await import("../../../pipelines/lib/original-check.mjs");
const { directions } = await import("../../../pipelines/lib/original-text.mjs");
const { audioRelPath } = await import("@/lib/audio");
const { ALL_TEAMS, actAs, closeDb, db } = await import("@/lib/db");
const { spokenHash } = await import("@/lib/generation/spoken-hash");
const { loadLanguages } = await import("@/lib/languages/catalogue");
const { planMove, repairShown } = await import("@/lib/original-repair");
const { undoMoves, writeMoves } = await import("@/lib/original-repair-write");
const { makeShort } = await import("@/lib/places/tools");
const { speakPlayerTokens } = await import("@/lib/player-words");
const { momentOf } = await import("@/lib/contributions/naming");
const { overrideOf } = await import("@/lib/quests/override");
const { spokenHasher } = await import("@/lib/quests/overrides");
const { corpus } = await import("@/lib/quests/catalogue");
const { staleInputs, staleWith } = await import("@/lib/quests/staleness");
const { isGeneratable } = await import("@/lib/readables/tools");
const { asTeam } = await import("@/lib/teams/acting");
const { skipReasonFor } = await import("@/lib/text-gate");
const { overrideSpokenHashes } = await import("@/lib/text-overrides/spoken");
const { withoutDirections } = await import("../../../pipelines/lib/original-text.mjs");
type Lang = import("@/lib/lang").Lang;
type TeamId = import("@/lib/teams/store").TeamId;
type Override = import("@/lib/quests/override").LineOverride;
type Move = import("@/lib/original-repair-write").Move;
type Caption = import("@/lib/original-repair-write").Caption;
type Written = import("@/lib/original-repair-write").Written;
type Faults = { id: string; found: string[] }[];

// A team's language speaks its tokens with words its row holds.
await loadLanguages();
const client = await db().connect();
// Every team's rows: the site reads one team's at a time.
await client.query(`select set_config('spoken.team', $1, false)`, [ALL_TEAMS]);

/** One transaction on `client`, the only session here that may write. */
async function writing<T>(work: () => Promise<T>): Promise<T> {
  await client.query(`set default_transaction_read_only = off`);
  await client.query("begin");
  try {
    await actAs(client, ALL_TEAMS);
    // A held row means somebody is saving it: give up rather than queue the site's saves behind this.
    await client.query(`set local lock_timeout = '10s'`);
    const result = await work();
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    await client.query(`set default_transaction_read_only = on`).catch(() => {});
  }
}

if (undo) {
  const written = JSON.parse(await readFile(undo, "utf8")) as Written;
  const back = await writing(() => undoMoves(client, written));
  console.log(`put back ${back.lines} of ${written.lines.length} originals, ${back.overrides} of ${written.overrides.length} overrides, ${back.captions} of ${written.captions.length} recordings' words`);
  client.release();
  await closeDb();
  process.exit(0);
}
const rows = async <T,>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[];
const ask = async (sql: string) => (await client.query({ text: sql, rowMode: "array" })).rows.map(([value]: string[]) => value);

const TEXTS = {
  quests: `select "lineId", "text", "playerGender", "variant", "fileName" from "quest_line" where "lang" = $1 and "isCurrent" and "lineId" = any($2::text[])`,
  readables: `select "lineId", "text", null as "playerGender" from "book_line" where "lang" = $1 and "isCurrent" and "lineId" = any($2::text[])`,
  places: `select "lineId", "full" as "text", "short", "shortIsManual", null as "playerGender" from "lore_line" where "lang" = $1 and "isCurrent" and "lineId" = any($2::text[])`,
  bosses: `select 'boss:' || b."map" || ':' || b."key" as "lineId", l."text", null as "playerGender" from "boss_line" l join "boss" b on b."id" = l."bossId"
            where l."lang" = $1 and l."isCurrent" and 'boss:' || b."map" || ':' || b."key" = any($2::text[])`,
} as const;
type Section = keyof typeof TEXTS;
type Original = { lineId: string; text: string; playerGender: "m" | "f" | null; variant?: number; fileName?: string; short?: string; shortIsManual?: boolean };
type Take = {
  id: string; teamId: TeamId; team: string; file: string; lineId: string; version: number; spokenHash: string | null;
  provider: "elevenlabs" | "fish" | "import" | "voicestudio"; modelId: string | null; voice: string | null; narratorVoice: string | null;
  voiceId: string | null; createdAt: Date; shownText: string | null; wordTimes: number[] | null;
};

const FOLDERS = { q: "quests", g: "gossip", f: "followup" };
const [onlySection, onlyLang] = apply?.split(":") ?? [];
const sections = (Object.keys(TEXTS) as Section[]).filter((section) => !apply || section === onlySection);
const langs = (await rows<{ code: Lang }>(`select "code" from "language" where "code" !~ '^xq' order by 1`))
  .map((row) => row.code)
  .filter((lang) => !apply || lang === onlyLang);
if (langs.length === 0) stop(`no language ${onlyLang}`);
const moves: Move[] = [];
const captions: Caption[] = [];
const groups = sections.length * langs.length;
const report: Record<string, unknown>[] = [];
const sum = { lines: 0, written: 0, marked: 0, left: 0, takes: 0, retimed: 0, untimed: 0, wrongCount: 0, checked: 0, changed: 0 };
const started = Date.now();
let done = 0;
for (const section of sections) {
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
    const eta = Math.round(((Date.now() - started) / done) * (groups - done) / 1000);
    console.log(`[${done}/${groups}, about ${eta}s left] ${section} ${lang}: ${faults.length} lines, ${cued.length} recordings with a cue in their words`);

    const found = await rows<Original>(TEXTS[section], [lang, [...new Set(faults.map((f) => f.id))]]);
    const originals = new Map(found.map((row) => [row.lineId, row]));
    const teams = new Map(live.map((take) => [take.teamId, take.team]));
    // In one read: asked line by line, a language is minutes of round trips to a far database.
    const gameKey = (lineId: string, variant = 0) =>
      section === "quests" ? `${momentOf(lineId.replace(/~.*$/, ""))}#${variant}` : lineId;
    const says = new Map<string, string[]>();
    if (section === "quests" || section === "readables") {
      const keys = new Set([...found.map((row) => gameKey(row.lineId, row.variant)), ...cued.map((take) => gameKey(take.lineId))]);
      for (const { key, text } of await rows<{ key: string; text: string }>(
        `select * from (${gameTextsSql(section, "classic", lang)}) s where "key" = any($1::text[])`,
        [[...keys]],
      )) says.set(key, [...(says.get(key) ?? []), text]);
    }
    const game = (lineId: string, variant?: number) => says.get(gameKey(lineId, variant)) ?? [];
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

    const hashers = new Map<string, Awaited<ReturnType<typeof spokenHasher>>>();
    if (apply && section === "quests") {
      for (const team of teams.keys()) hashers.set(team, await asTeam(lang, team, () => spokenHasher(lang, index)));
    }
    for (const row of found) {
      const id = row.lineId;
      const says = game(id, row.variant);
      if (directions(row.text, says).length === 0) continue;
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
      if (apply) {
        const gate = section === "readables" ? isGeneratable(speakPlayerTokens(words, lang, null, "classic")) : null;
        const skipReason = section === "quests" ? skipReasonFor(words, lang, row.playerGender, "classic") : (gate?.skipReason ?? null);
        moves.push({
          lineId: id, variant: row.variant ?? null, before: row.text, after: words,
          short: section !== "places" ? null : row.shortIsManual ? withoutDirections(row.short!, []) : makeShort(words),
          generatable: gate?.generatable ?? skipReason === null, skipReason,
          overrides: await Promise.all(steps.filter((step) => step.step !== "leave").map(async (step) => ({
            teamId: step.team, key: step.key, text: step.text, originalHash: step.originalHash,
            spokenHashes: step.step === "mark" ? null
              : section === "quests" ? hashers.get(step.team)!(step.key, step.text)
              : await asTeam(lang, step.team, () => overrideSpokenHashes(section, lang, step.key, step.text)),
            was: overrides.get(step.team)?.get(step.key) ?? null,
          }))),
        });
      }
      report.push({
        section, lang, line: id, variant: row.variant, before: row.text, after: words,
        overrides: steps.map((step) => ({ ...step, team: teams.get(step.team as TeamId) })),
      });
    }

    for (const take of cued) {
      const said = repairShown(take.shownText!, take.wordTimes, game(take.lineId));
      if (said.text === take.shownText) continue;
      sum.takes++;
      if (said.times) sum.retimed++;
      else sum.untimed++;
      if (said.times && said.times.length !== said.text.split(/\s+/).filter(Boolean).length) sum.wrongCount++;
      captions.push({ id: take.id, before: take.shownText!, after: said.text, was: take.wordTimes, times: said.times });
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
if (!apply) console.log("nothing was written to the database");
else if (sum.changed || sum.wrongCount) {
  process.exitCode = 1;
  console.error("nothing was written to the database: a recording would change state or lose its times' fit");
} else {
  const written = await writing(async () => {
    const result = await writeMoves(client, onlySection as Section, onlyLang as Lang, moves, captions);
    // Before the commit, so no write is ever without its undo. `wx` keeps an earlier write's file.
    await writeFile(undoTo!, `${JSON.stringify(result, null, 1)}\n`, { flag: "wx" });
    return result;
  });
  console.log(`wrote ${written.lines.length} originals, ${written.overrides.length} overrides and ${written.captions.length} recordings' words; undo with --undo=${undoTo}`);
  if (written.skipped.length) console.log(`left ${written.skipped.length} that changed meanwhile, run again for them: ${written.skipped.join(", ")}`);
}
client.release();
await closeDb();
