/**
 * Which quests only one side can take, read as the pack build splits them
 * (pipelines/quests/tts_cli/factions.py), so a line is voiced for the races whose pack carries it.
 */
import "server-only";

import fs from "node:fs/promises";
import path from "node:path";

import { CORPUS_PATH } from "@/lib/paths";

import type { Side } from "./readers";

/** The `races` bits of the Compendium. BigInt: the Skyborne's are past 32 bits. */
const SIDE_RACES: Record<Side, bigint> = {
  alliance: 1n | 4n | 8n | 64n | (1n << 32n),
  horde: 2n | 16n | 32n | 128n | (1n << 33n),
};

/** Each quest the Compendium lists, null where either side may take it. */
export function compendiumSides(lua: string): Map<number, Side | null> {
  const quests = lua.split("\tquests = {").at(-1)!.split("\tsorts = {")[0];
  const sides = new Map<number, Side | null>();
  for (const [, quest, fields] of quests.matchAll(/^\t\t\[(\d+)\] = \{ (.*) \},$/gm)) {
    const races = BigInt(/\braces = (\d+)/.exec(fields)?.[1] ?? 0);
    const only = (side: Side) => races !== 0n && (races & ~SIDE_RACES[side]) === 0n;
    sides.set(Number(quest), only("alliance") ? "alliance" : only("horde") ? "horde" : null);
  }
  return sides;
}

let loaded: Promise<Map<number, Side | null>> | undefined;

/** Throws where the files are missing: guessing "both sides" would buy twice the variants. */
export function questSides(): Promise<Map<number, Side | null>> {
  loaded ??= read().catch((error) => {
    loaded = undefined;
    throw error;
  });
  return loaded;
}

async function read(): Promise<Map<number, Side | null>> {
  const root = path.resolve(path.dirname(CORPUS_PATH), "..", "..", "..");
  // A deployed site has these only among the files its pack releases are built from.
  const tools = path.join(root, "release-tools");
  const base = (await fs.stat(tools).catch(() => null)) ? tools : root;
  const [lua, exported] = await Promise.all([
    fs.readFile(path.join(base, "addons/Spoken_Quests/Data/Compendium.lua"), "utf8"),
    fs.readFile(path.join(base, "pipelines/quests/corpus/factions.json"), "utf8"),
  ]);
  const listed = compendiumSides(lua);
  if (listed.size === 0) throw new Error("the Compendium lists no quests");
  const sides = new Map<number, Side | null>(
    Object.entries((JSON.parse(exported).sides ?? {}) as Record<string, Side>).map(([quest, side]) => [Number(quest), side]),
  );
  for (const [quest, side] of listed) sides.set(quest, side);
  return sides;
}
