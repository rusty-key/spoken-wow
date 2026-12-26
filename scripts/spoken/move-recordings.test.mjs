// Runs the script players run on made-up game folders. The PowerShell one runs where pwsh is
// installed, as in CI.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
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

function run(kind, g, back = false) {
  const [exe, args] = SCRIPTS[kind](g, back);
  const res = spawnSync(exe, args, { encoding: "utf8", env: { ...process.env, PATH: g.bin + delimiter + process.env.PATH } });
  return { code: res.status, out: res.stdout + res.stderr };
}

async function withGame(fn) {
  const g = setup();
  try {
    await fn(g);
  } finally {
    rmSync(g.base, { recursive: true, force: true });
  }
}

function setup() {
  const base = mkdtempSync(join(tmpdir(), "move recordings "));
  const game = join(base, "World of Warcraft", "_forever_");
  const addons = join(game, "Interface", "AddOns");
  const moved = join(game, "Sound", "Spoken");
  mkdirSync(join(addons, "Spoken"), { recursive: true });
  cpSync(PLAYER, join(addons, "Spoken", "SoundUtils.lua"));
  const bin = join(base, "bin");
  mkdirSync(bin);
  const processes = (text) => {
    write(join(bin, "ps"), `#!/bin/sh\ncat <<'END'\n${text}\nEND\n`);
    chmodSync(join(bin, "ps"), 0o755);
  };
  processes("bash bash move-recordings.sh /Applications/World of Warcraft/_forever_");
  return { base, game, addons, moved, bin, processes, inside: (p) => clips(join(addons, p)), outside: (p) => clips(join(moved, p)) };
}

const SCRIPTS = {
  sh: (g, back) => ["bash", [join(HERE, "move-recordings.sh"), g.game, ...(back ? ["--back"] : [])]],
  ps1: (g, back) => [PWSH, ["-NoProfile", "-File", join(HERE, "move-recordings.ps1"), "-Game", g.game, ...(back ? ["-Back"] : [])]],
};
const missing = {
  sh: process.platform === "win32" && "needs bash",
  ps1: spawnSync(PWSH, ["-v"]).status !== 0 && "needs pwsh",
};

for (const kind of Object.keys(SCRIPTS)) {
  const it = (name, fn) => test(`${kind}: ${name}`, { skip: missing[kind] }, () => withGame(fn));

  it("moves the clips alone, and back", (g) => {
    const places = { "Sounds/1/01.ogg": "a", "Sounds/2.ogg": "b" };
    const quests = { "generated/sounds/quests/1-accept.ogg": "q" };
    pack(g.game, PLACES, places);
    pack(g.game, QUESTS, quests);
    write(join(g.addons, "Other_SpokenAudio", "Sounds", "x.ogg"), "theirs");
    write(join(g.addons, "SpokenX_Audio", "Sounds", "x.ogg"), "theirs");
    assert.equal(run(kind, g).code, 0);
    assert.deepEqual([g.inside(PLACES), g.outside(PLACES)], [{}, places]);
    assert.deepEqual([g.inside(QUESTS), g.outside(QUESTS)], [{}, quests]);
    assert.ok(existsSync(join(g.addons, PLACES, "Lookup.lua")));
    assert.deepEqual(readdirSync(g.moved).sort(), [PLACES, QUESTS]);

    assert.match(run(kind, g).out, /Nothing to move/);
    assert.deepEqual(g.outside(PLACES), places);

    assert.equal(run(kind, g, true).code, 0);
    assert.deepEqual([g.inside(PLACES), g.inside(QUESTS)], [places, quests]);
    assert.equal(existsSync(g.moved), false);
  });

  it("an updated pack replaces what was moved before", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "old", "Sounds/gone.ogg": "old" });
    run(kind, g);
    pack(g.game, PLACES, { "Sounds/1.ogg": "new", "Sounds/3.ogg": "new" });
    assert.equal(run(kind, g).code, 0);
    assert.deepEqual(g.outside(PLACES), { "Sounds/1.ogg": "new", "Sounds/3.ogg": "new" });
    assert.deepEqual(readdirSync(join(g.moved, PLACES)), ["Sounds"]);
  });

  it("finishes a move stopped halfway by hand, losing no clip", (g) => {
    for (const listed of [3, null]) {
      pack(g.game, PLACES, { "Sounds/1.ogg": "new", "Sounds/2/01.ogg": "new" }, { listed });
      write(join(g.moved, PLACES, "Sounds", "1.ogg"), "old");
      write(join(g.moved, PLACES, "Sounds", "3", "01.ogg"), "moved");
      assert.equal(run(kind, g).code, 0);
      assert.deepEqual(g.outside(PLACES), { "Sounds/1.ogg": "new", "Sounds/2/01.ogg": "new", "Sounds/3/01.ogg": "moved" });
    }
  });

  it("back leaves a pack that has its own clips in AddOns", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "old" });
    run(kind, g);
    pack(g.game, PLACES, { "Sounds/1.ogg": "new" });
    assert.match(run(kind, g, true).out, /AddOns has its own files/);
    assert.deepEqual([g.inside(PLACES), g.outside(PLACES)], [{ "Sounds/1.ogg": "new" }, { "Sounds/1.ogg": "old" }]);
  });

  it("back joins a pack that is partly in AddOns, whose clips win", (g) => {
    for (const listed of [3, null]) {
      pack(g.game, PLACES, { "Sounds/1.ogg": "new" }, { listed });
      write(join(g.moved, PLACES, "Sounds", "1.ogg"), "old");
      write(join(g.moved, PLACES, "Sounds", "2", "01.ogg"), "moved");
      write(join(g.moved, PLACES, "Sounds", "3.ogg"), "moved");
      assert.equal(run(kind, g, true).code, 0);
      assert.deepEqual([g.inside(PLACES), g.outside(PLACES)], [{ "Sounds/1.ogg": "new", "Sounds/2/01.ogg": "moved", "Sounds/3.ogg": "moved" }, {}]);
      rmSync(join(g.addons, PLACES), { recursive: true });
    }
  });

  it("a move that fails leaves the pack whole in AddOns", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "old" });
    run(kind, g);
    const dir = pack(g.game, PLACES, { "Sounds/1.ogg": "new" });
    chmodSync(dir, 0o555);
    const res = run(kind, g);
    chmodSync(dir, 0o755);
    assert.equal(res.code, 1);
    assert.match(res.out, /could not be moved/);
    assert.deepEqual([g.inside(PLACES), g.outside(PLACES)], [{ "Sounds/1.ogg": "new" }, {}]);
  });

  it("names a pack that is gone, and deletes nothing of it", (g) => {
    write(join(g.moved, PLACES, "Sounds", "1.ogg"), "x");
    write(join(g.game, "Sound", "mine.ogg"), "mine");
    assert.match(run(kind, g).out, new RegExp(`${PLACES}: its pack is gone`));
    assert.deepEqual(clips(join(g.game, "Sound")), { [`Spoken/${PLACES}/Sounds/1.ogg`]: "x", "mine.ogg": "mine" });
  });

  it("touches nothing behind a link", (g) => {
    const one = { "Sounds/1.ogg": "a" };
    const real = join(g.base, "real");
    renameSync(pack(g.game, PLACES, one), real);
    symlinkSync(real, join(g.addons, PLACES));
    assert.match(run(kind, g).out, /a link, left/);
    assert.deepEqual(clips(real), one);

    pack(g.game, QUESTS, one);
    symlinkSync(join(g.base, "elsewhere"), join(g.game, "Sound"));
    mkdirSync(join(g.base, "elsewhere"));
    const res = run(kind, g);
    assert.equal(res.code, 1);
    assert.match(res.out, /is a link/);
    assert.deepEqual(g.inside(QUESTS), one);
  });

  it("refuses a Spoken that would not find the clips", (g) => {
    pack(g.game, PLACES, { "Sounds/1.ogg": "a" });
    write(join(g.addons, "Spoken", "SoundUtils.lua"), "PlaySoundFile(path)");
    const res = run(kind, g);
    assert.equal(res.code, 1);
    assert.match(res.out, /3\.17\.0/);
    assert.deepEqual(g.inside(PLACES), { "Sounds/1.ogg": "a" });
  });

  it("refuses a folder that is no game", (g) => {
    assert.equal(run(kind, { ...g, game: g.base }).code, 1);
  });
}

const PROCESSES = [
  ["/Applications/Wo /Applications/World of Warcraft/_forever_/World of Warcraft Classic.app/Contents/MacOS/World of Warcraft Classic", true],
  ["wine64-preloader Z:\\games\\_forever_\\WowClassic.exe", true],
  ["wine64-preloader Z:\\WowUp\\_forever_\\Wow.exe", true],
  ["/Applications/Wo /Applications/WowUp-CF.app/Contents/MacOS/WowUp-CF", false],
  ["wine64-preloader C:\\Program Files\\WowUp\\WowUp.exe", false],
  ["/Applications/Wo /Applications/World of Warcraft/_forever_/Utils/WowVoiceProxy.app/Contents/MacOS/WowVoiceProxy", false],
  ["wine64-preloader Z:\\games\\_forever_\\Utils\\WowVoiceProxy.exe", false],
];
for (const [line, open] of PROCESSES) {
  test(`sh: ${open ? "refuses" : "moves"} while this runs: ${line}`, { skip: missing.sh }, () =>
    withGame((g) => {
      pack(g.game, PLACES, { "Sounds/1.ogg": "a" });
      g.processes(line);
      assert.equal(run("sh", g).code, open ? 1 : 0);
      assert.deepEqual(g.inside(PLACES), open ? { "Sounds/1.ogg": "a" } : {});
    }));
}

for (const [name, open] of [["WowClassic", true], ["WowUp-CF", false], ["WowVoiceProxy", false]]) {
  test(`ps1: ${open ? "refuses" : "moves"} while ${name} runs`, { skip: missing.ps1 || (process.platform !== "linux" && "needs Linux") }, () =>
    withGame(async (g) => {
      pack(g.game, PLACES, { "Sounds/1.ogg": "a" });
      // The process is named after the link, and waits for input that never comes.
      symlinkSync("/bin/bash", join(g.bin, name));
      const other = spawn(join(g.bin, name), ["-c", "read x"], { stdio: ["pipe", "ignore", "ignore"] });
      try {
        assert.equal(run("ps1", g).code, open ? 1 : 0);
        assert.deepEqual(g.inside(PLACES), open ? { "Sounds/1.ogg": "a" } : {});
      } finally {
        // Until it is waited for, the ended process still shows to the next test.
        const ended = once(other, "exit");
        other.kill();
        await ended;
      }
    }));
}
