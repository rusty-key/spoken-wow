/** Against a real Postgres: needs DATABASE_URL and migrations applied. */
import { afterAll, afterEach, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { OriginalTextError } from "@/lib/original-text";
import { asSystem } from "@/lib/teams/testing";

import { restoreLore } from "./lore";

const lineId = `z:test-${Math.random().toString(36).slice(2, 10)}`;

afterEach(() => asSystem.query(`delete from "lore_line" where "lineId" = $1`, [lineId]));
afterAll(closeDb);

it("refuses to restore a version whose short text holds a direction", async () => {
  await asSystem.query(
    `insert into "lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "name", "full", "short")
     values ($1, 'deDE', 1, false, 'edited', 1411, 'zone', 'Durotar', 'Ein trockenes Land.', '[ruhig] Trocken.')`,
    [lineId],
  );
  await expect(restoreLore(lineId, 1, "deDE", null)).rejects.toThrow(OriginalTextError);
});
