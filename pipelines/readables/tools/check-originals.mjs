// Stops Spoken's text export when a text it ships holds a voice direction or a token the game
// cannot fill: players read it as written, in the captions and the Compendium.
//
//   node pipelines/readables/tools/check-originals.mjs      every section, every client language
//
// A sound pack's release checks its own section and language (scripts/audio/sounds.mjs).

import pg from "pg";

import { loadEnv } from "../../lib/env.mjs";
import { CODES } from "../../lib/locales.mjs";
import { AWAITING_REPAIR, textFaults, verdict } from "../../lib/original-check.mjs";
import { playerWordsSql, registerPlayerWordRows } from "../../lib/player-words.mjs";

await loadEnv("readables");
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set -- the text lives in Postgres");

const pool = new pg.Pool({ connectionString: url });
const ask = async (sql) => (await pool.query({ text: sql, rowMode: "array" })).rows.map(([value]) => value);

try {
  registerPlayerWordRows((await pool.query({ text: playerWordsSql("classic"), rowMode: "array" })).rows);
  let stopped = 0;
  for (const section of Object.keys(AWAITING_REPAIR)) {
    for (const lang of CODES) {
      const { stops, message } = verdict(section, lang, await textFaults(ask, { section, lang }));
      if (message) (stops ? console.error : console.warn)(message);
      if (stops) stopped++;
    }
  }
  if (stopped) {
    console.error(`error: ${stopped} of the texts above must be fixed before Spoken ships them`);
    process.exitCode = 1;
  } else {
    console.log("the originals hold only what players read, save those waiting for their repair");
  }
} finally {
  await pool.end();
}
