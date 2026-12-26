// Runs the script players run on made-up game folders. The PowerShell one runs where pwsh is
// installed, as in CI.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PWSH = process.env.PWSH ?? "pwsh";
const PLAYER = join(HERE, "..", "..", "addons", "Spoken", "SoundUtils.lua");
const PLACES = "SpokenPlacesAudio_deDE";
const QUESTS = "SpokenQuestsAudioShared";

function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function pack(game, name, clips, { listed = Object.keys(clips).length } = {}) {
  const dir = join(game, "Interface", "AddOns", name);
  write(join(dir, `${name}.toc`), listed === null ? "## Title: x\r\n" : `## Title: x\r\n## X-Spoken-Files: ${listed}\r\n`);
  write(join(dir, "Lookup.lua"), "data");
  for (const [path, text] of Object.entries(clips)) write(join(dir, path), text);
  return dir;
}

/** The clips under a folder, by path. */
function clips(root) {
  if (!existsSync(root)) return {};
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.(ogg|mp3)$/.test(e.name))
      .map((e) => join(e.parentPath, e.name))
      .sort()
      .map((file) => [relative(root, file).replaceAll("\\", "/"), readFileSync(file, "utf8")]),
  );
}

function setup() {
  const base = mkdtempSync(join(tmpdir(), "move recordings "));
  const game = join(base, "World of Warcraft", "_forever_");
  mkdirSync(join(game, "Interface", "AddOns", "Spoken"), { recursive: true });
  cpSync(PLAYER, join(game, "Interface", "AddOns", "Spoken", "SoundUtils.lua"));
  const bin = join(base, "bin");
  mkdirSync(bin);
  const processes = (text) => {
    write(join(bin, "ps"), `#!/bin/sh\ncat <<'END'\n${text}\nEND\n`);
    chmodSync(join(bin, "ps"), 0o755);
  };
  processes("bash bash move-recordings.sh /Applications/World of Warcraft/_forever_");
  return { base, game, bin, processes, inside: (p) => clips(join(game, "Interface", "AddOns", p)), outside: (p) => clips(join(game, "Sound", "Spoken", p)) };
}

const SCRIPTS = {
  sh: (g, back) => ["bash", [join(HERE, "move-recordings.sh"), g.game, ...(back ? ["--back"] : [])]],
  ps1: (g, back) => [PWSH, ["-NoProfile", "-File", join(HERE, "move-recordings.ps1"), "-Game", g.game, ...(back ? ["-Back"] : [])]],
};
const missing = {
  sh: process.platform === "win32" && "needs bash",
  ps1: spawnSync(PWSH, ["-v"]).status !== 0 && "needs pwsh",
};

for (const [kind, command] of Object.entries(SCRIPTS)) {
  const run = (g, back = false) => {
    const [exe, args] = command(g, back);
    const res = spawnSync(exe, args, { encoding: "utf8", env: { ...process.env, PATH: g.bin + delimiter + process.env.PATH } });
    return { code: res.status, out: res.stdout + res.stderr };
  };
  const it = (name, fn) =>
    test(`${kind}: ${name}`, { skip: missing[kind] }, () => {
      const g = setup();
      try {
        fn(g);
      } finally {
        rmSync(g.base, { recursive: true, force: true });
      }
    });

  it("moves the clips alone, and back", (g) => {
    const places = { "Sounds/1/01.ogg": "a", "Sounds/2.ogg": "b" };
    const quests = { "generated/sounds/quests/1-accept.ogg": "q" };
    pack(g.game, PLACES, places);
    pack(g.game, QUESTS, quests);
    write(join(g.game, "Interface", "AddOns", "Other_SpokenAudio", "Sounds", "x.ogg"), "theirs");
    write(join(g.game, "Interface", "AddOns", "SpokenX_Audio", "Sounds", "x.ogg"), "theirs");
    assert.equal(run(g).code, 0);
    assert.deepEqual([g.inside(PLACES), g.outside(PLACES)], [{}, places]);
    assert.deepEqual([g.inside(QUESTS), g.outside(QUESTS)], [{}, quests]);
    assert.ok(existsSync(join(g.game, "Interface", "AddOns", PLACES, "Lookup.lua")));
    assert.deepEqual(readdirSync(join(g.game, "Sound", "Spoken")).sort(), [PLACES, QUESTS]);

    assert.match(run(g).out, /Nothing to move/);
    assert.deepEqual(g.outside(PLACES), places);

    assert.equal(run(g, true).code, 0);
    assert.deepEqual([g.inside(PLACES), g.inside(QUESTS)], [places, quests]);
    assert.equal(existsSync(join(g.game, "Sound", "Spoken")), false);
  });

  it("an updated pack replaces what was moved before", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "old", "Sounds/gone.ogg": "old" });
    run(g);
    pack(g.game, PLACES, { "Sounds/1.ogg": "new", "Sounds/3.ogg": "new" });
    assert.equal(run(g).code, 0);
    assert.deepEqual(g.outside(PLACES), { "Sounds/1.ogg": "new", "Sounds/3.ogg": "new" });
    assert.deepEqual(readdirSync(join(g.game, "Sound", "Spoken", PLACES)), ["Sounds"]);
  });

  it("finishes a move stopped halfway by hand, losing no clip", (g) => {
    for (const listed of [3, null]) {
      pack(g.game, PLACES, { "Sounds/1.ogg": "new", "Sounds/2/01.ogg": "new" }, { listed });
      write(join(g.game, "Sound", "Spoken", PLACES, "Sounds", "1.ogg"), "old");
      write(join(g.game, "Sound", "Spoken", PLACES, "Sounds", "3", "01.ogg"), "moved");
      assert.equal(run(g).code, 0);
      assert.deepEqual(g.outside(PLACES), { "Sounds/1.ogg": "new", "Sounds/2/01.ogg": "new", "Sounds/3/01.ogg": "moved" });
    }
  });

  it("picks up a run that was stopped with the earlier clips set aside", (g) => {
    const old = join(g.game, "Sound", "Spoken", PLACES, "Sounds.old", "1.ogg");
    pack(g.game, PLACES, {});
    write(old, "old");
    assert.equal(run(g).code, 0);
    assert.deepEqual(g.outside(PLACES), { "Sounds/1.ogg": "old" });
  });

  it("back leaves a pack that has its own clips in AddOns", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "old" });
    run(g);
    pack(g.game, PLACES, { "Sounds/1.ogg": "new" });
    assert.match(run(g, true).out, /AddOns has its own files/);
    assert.deepEqual([g.inside(PLACES), g.outside(PLACES)], [{ "Sounds/1.ogg": "new" }, { "Sounds/1.ogg": "old" }]);
  });

  it("a move that fails leaves both sets of clips where they were", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "old" });
    run(g);
    const dir = pack(g.game, PLACES, { "Sounds/1.ogg": "new" });
    chmodSync(dir, 0o555);
    const res = run(g);
    chmodSync(dir, 0o755);
    assert.equal(res.code, 1);
    assert.match(res.out, /could not be moved/);
    assert.deepEqual([g.inside(PLACES), g.outside(PLACES)], [{ "Sounds/1.ogg": "new" }, { "Sounds/1.ogg": "old" }]);
  });

  it("names a pack that is gone, and deletes nothing of it", (g) => {
    write(join(g.game, "Sound", "Spoken", PLACES, "Sounds", "1.ogg"), "x");
    write(join(g.game, "Sound", "mine.ogg"), "mine");
    assert.match(run(g).out, new RegExp(`${PLACES}: its pack is gone`));
    assert.deepEqual(clips(join(g.game, "Sound")), { [`Spoken/${PLACES}/Sounds/1.ogg`]: "x", "mine.ogg": "mine" });
  });

  it("touches nothing behind a link", (g) => {
    const one = { "Sounds/1.ogg": "a" };
    const real = join(g.base, "real");
    renameSync(pack(g.game, PLACES, one), real);
    symlinkSync(real, join(g.game, "Interface", "AddOns", PLACES));
    assert.match(run(g).out, /a link, left/);
    assert.deepEqual(clips(real), one);

    pack(g.game, QUESTS, one);
    symlinkSync(join(g.base, "elsewhere"), join(g.game, "Sound"));
    mkdirSync(join(g.base, "elsewhere"));
    const res = run(g);
    assert.equal(res.code, 1);
    assert.match(res.out, /is a link/);
    assert.deepEqual(g.inside(QUESTS), one);
  });

  it("refuses a Spoken that would not find the clips", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "a" });
    write(join(g.game, "Interface", "AddOns", "Spoken", "SoundUtils.lua"), "PlaySoundFile(path)");
    const res = run(g);
    assert.equal(res.code, 1);
    assert.match(res.out, /3\.17\.0/);
    assert.deepEqual(g.inside(PLACES), { "Sounds/1.ogg": "a" });
  });

  it("refuses a folder that is no game", (g) => {
    assert.equal(run({ ...g, game: g.base }).code, 1);
  });
}

for (const line of [
  "/Applications/Wo /Applications/World of Warcraft/_forever_/World of Warcraft Classic.app/Contents/MacOS/World of Warcraft Classic",
  "wine64-preloader Z:\\games\\_forever_\\WowClassic.exe",
]) {
  test(`sh: refuses while the game is open: ${line}`, { skip: missing.sh }, () => {
    const g = setup();
    pack(g.game, PLACES, { "Sounds/1.ogg": "a" });
    g.processes(line);
    const res = spawnSync("bash", [join(HERE, "move-recordings.sh"), g.game], { encoding: "utf8", env: { ...process.env, PATH: g.bin + delimiter + process.env.PATH } });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Close the game/);
    assert.deepEqual(g.inside(PLACES), { "Sounds/1.ogg": "a" });
    rmSync(g.base, { recursive: true, force: true });
  });
}
