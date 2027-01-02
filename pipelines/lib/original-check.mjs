// What a release asks of the text it ships: the rule of original-text.mjs, over every current
// original of a section and language, and over the words saved with the takes its captions show.
//
// The saves refuse such text already. This catches what reached the database another way, and what
// was there before the rule.
import { DEFAULT_GAME, tableOf } from "./games.mjs";
import { directions, originalFaults } from "./original-text.mjs";

const BASE_LANG = "enUS";

/**
 * The languages whose text still holds directions from before the rule. Their releases go out with
 * a warning, or every one of them would stop until the whole language is repaired; any other
 * language's stop. Take a language out once its text is repaired, and never add one: a new fault
 * is fixed on the site.
 */
export const AWAITING_REPAIR = {
  quests: ["deDE", "esES", "esMX", "frFR", "itIT", "ptBR", "ruRU"],
  readables: ["esES", "esMX", "itIT", "ptBR"],
  places: ["frFR"],
  bosses: [],
};

/** Anything else cannot break the rule, and most of a language has none of these. */
const SUSPECT = `~ '[][_$|]'`;

/** A line's moment: the sides of a split by player gender and a take's voice are one. */
const momentSql = (id) => `regexp_replace(regexp_replace(${id}, '~.*$', ''), ':[mf]$', '')`;

/**
 * SQL for whether a row's text is the game's own words: the world database's, a player's client's
 * (its note, contributions/notes.ts, whatever its origin), or for another language the English it
 * was translated from.
 */
export const gameRowSql = (lang) => `"origin" = 'extracted' or "note" ~ 'contribution #[0-9]+$'${lang === BASE_LANG ? "" : ` or "lang" = '${BASE_LANG}' and "isCurrent"`}`;

const SECTIONS = {
  quests: {
    lines: (game) => `select "lineId" as "id", ${momentSql(`"lineId"`)} || '#' || "variant" as "key", "text"
                        from ${tableOf(game, "quest_line")} where "lang" = :lang and "isCurrent"`,
    takeKey: `${momentSql(`c."lineId"`)} || '#0'`,
    game: (game, lang) => `select ${momentSql(`"lineId"`)} || '#' || "variant" as "key", t."text"
                             from ${tableOf(game, "quest_line")},
                                  lateral (values (case when ${gameRowSql(lang)} then "text" end), ("localeText"), ("originalText")) as t("text")
                            where "lang" in (:lang, '${BASE_LANG}')`,
  },
  readables: {
    lines: (game) => `select l."lineId" as "id", l."lineId" as "key", l."text"
                        from ${tableOf(game, "book_line")} l
                        join ${tableOf(game, "book_page")} p on p."lineId" = l."lineId" and p."aliasOf" is null
                       where l."lang" = :lang and l."isCurrent"`,
    takeKey: `c."lineId"`,
    game: (game, lang) => `select "lineId" as "key", "text" from ${tableOf(game, "book_line")}
                            where "lang" in (:lang, '${BASE_LANG}') and (${gameRowSql(lang)})`,
  },
  // Spoken's own prose: no bracket in it is the game's.
  places: {
    lines: (game) => `select "lineId" as "id", "lineId" as "key", "full" as "text"
                        from ${tableOf(game, "lore_line")} where "lang" = :lang and "isCurrent"`,
    takeKey: `c."lineId"`,
  },
  bosses: {
    lines: (game) => `select 'boss:' || b."map" || ':' || b."key" as "id", '' as "key", l."text"
                        from ${tableOf(game, "boss_line")} l join ${tableOf(game, "boss")} b on b."id" = l."bossId"
                       where l."lang" = :lang and l."isCurrent" and not b."retired"`,
    takeKey: `''`,
  },
};

function suspectsSql(rows, section, game, lang) {
  const says = SECTIONS[section].game?.(game, lang);
  return `with "suspect" as materialized (select * from (${rows}) r where r."text" ${SUSPECT})
          ${says ? `, "says" as materialized (
             select r."key", json_agg(distinct r."text") as "texts" from (${says}) r
              where r."text" ${SUSPECT} and r."key" in (select "key" from "suspect") group by r."key")` : ""}
          select json_build_object('id', s."id", 'text', s."text", 'game', ${says ? `coalesce(g."texts", '[]')` : `'[]'::json`})::text
            from "suspect" s ${says ? `left join "says" g on g."key" = s."key"` : ""} order by s."id"`.replaceAll(":lang", `'${lang}'`);
}

/**
 * What breaks the rule in a section's text: `{ id, found }[]`.
 *
 * @param ask runs SQL and gives its one column back, a string a row
 * @param clips SQL for the clips whose saved words the release also ships (releaseClipsSql)
 * @param ships whether a clip's file is in the release
 */
export async function textFaults(ask, { section, lang, game = DEFAULT_GAME, clips = null, ships = () => true }) {
  if (!/^[a-z]{2}[A-Z]{2}$/.test(lang)) throw new Error(`${lang} is not a language code`);
  const read = async (rows) => (await ask(suspectsSql(rows, section, game, lang))).map((row) => JSON.parse(row));

  const faults = [];
  for (const { id, text, game: says } of await read(SECTIONS[section].lines(game))) {
    const wrong = originalFaults(text, lang, { game: says, of: game });
    if (wrong) faults.push({ id, found: [...wrong.directions, ...wrong.tokens] });
  }
  if (clips) {
    // Only directions: a caption with a token left in it is not shipped at all (captionWords).
    const saved = `select c."file" as "id", ${SECTIONS[section].takeKey} as "key", c."shownText" #>> '{}' as "text" from ${clips} c`;
    for (const { id, text, game: says } of await read(saved)) {
      if (!ships(id)) continue;
      const found = directions(text, says).map((span) => span.found);
      if (found.length) faults.push({ id: `the recording ${id}`, found });
    }
  }
  return faults;
}

const NAMED = 20;

/**
 * What to say about `faults`, and whether the release stops: `{ stops, message }`, the message null
 * when there is nothing to say.
 */
export function verdict(section, lang, faults, awaiting = AWAITING_REPAIR) {
  const waits = awaiting[section].includes(lang);
  if (faults.length === 0) {
    return {
      stops: false,
      message: waits ? `${section} ${lang}: the text is repaired, so take ${lang} out of AWAITING_REPAIR (pipelines/lib/original-check.mjs)` : null,
    };
  }
  const named = faults.slice(0, NAMED).map(({ id, found }) => `  ${id}: ${[...new Set(found)].join(" ")}`);
  if (faults.length > NAMED) named.push(`  and ${faults.length - NAMED} more`);
  return {
    stops: !waits,
    message: [
      `${section} ${lang}: players would read a voice direction or a raw token in ${faults.length} texts:`,
      ...named,
      waits
        ? `  ${lang} still waits for its repair, so the release goes on.`
        : `  Edit each line's original on the site so it holds only the words, and put the direction in the override.\n` +
          `  A recording keeps the words it was made with, so make a new one of it.`,
    ].join("\n"),
  };
}
