import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { developerList } from "./developers.mjs";

const REPO = 'SpokenDeveloperCharacters = SpokenDeveloperCharacters or {}\nSpokenDeveloperCharacters["Player-1-0000000A"] = true\n';

/** The GUIDs the list leaves tagged, run after a copy that loaded first. */
function tagged(lua) {
  const dir = mkdtempSync(join(tmpdir(), "developers-"));
  writeFileSync(join(dir, "list.lua"), lua);
  const script = `SpokenDeveloperCharacters = { ["Player-9-0000000F"] = true }
    dofile(${JSON.stringify(join(dir, "list.lua"))})
    local out = {} for guid in pairs(SpokenDeveloperCharacters) do out[#out + 1] = guid end
    table.sort(out) print(table.concat(out, ","))`;
  const run = spawnSync("luajit", ["-e", script], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim().split(",");
}

test("a team with no approved characters ships the repo list as it is", () => {
  assert.equal(developerList(REPO, []), REPO);
});

test("a team's approved characters join the list, and an earlier copy's stay", () => {
  const lua = developerList(REPO, ["Player-2-0000000C", "Player-2-0000000B"]);
  assert.deepEqual(tagged(lua), ["Player-1-0000000A", "Player-2-0000000B", "Player-2-0000000C", "Player-9-0000000F"]);
});

test("a GUID in any other shape is refused before it reaches the Lua", () => {
  assert.throws(() => developerList(REPO, ['Player-1-0000000A"] = true os.exit() --']), /not a GUID/);
});
