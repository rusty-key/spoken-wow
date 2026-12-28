/** Who opens /npcs, and which of its controls each maintainer gets. Needs DATABASE_URL and migrations applied. */
import { isValidElement, type ReactNode } from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Capability, Grant } from "@/lib/permissions";

const viewer = vi.hoisted(() => ({ role: null as string | null, grants: [] as Grant[] }));
vi.mock("@/lib/session", () => ({ currentSession: async () => ({ user: { id: "u1", role: viewer.role } }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => viewer,
}));
vi.mock("@/lib/users/ui-language", () => ({ uiLangOf: async () => null }));

import NpcEditor from "@/components/NpcEditor";
import { closeDb } from "@/lib/db";
import { upsertResolution } from "@/lib/npc/store";
import { asSystem, dropTeam, newTeamIn, plainTeam } from "@/lib/teams/testing";

import Page from "./page";

type EditorProps = Parameters<typeof NpcEditor>[0];

function editorIn(node: ReactNode): EditorProps | null {
  if (Array.isArray(node)) return node.map(editorIn).find(Boolean) ?? null;
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  return node.type === NpcEditor ? (node.props as unknown as EditorProps) : editorIn(node.props.children);
}

async function editor(lang = "enUS") {
  const page = await Page({ params: Promise.resolve({ lang }), searchParams: Promise.resolve({}) });
  return editorIn(page)!;
}

async function controls() {
  const { readOnly, renames, ownDirections } = await editor();
  return { readOnly, renames, ownDirections };
}

beforeEach(() => {
  viewer.role = null;
  viewer.grants = [];
});
afterAll(closeDb);

describe("/npcs", () => {
  it.each<[Capability, { renames: boolean; ownDirections: boolean }]>([
    ["text", { renames: true, ownDirections: false }],
    ["configure", { renames: false, ownDirections: true }],
    ["admin", { renames: false, ownDirections: true }],
    ["edit", { renames: false, ownDirections: false }],
    ["regenerate", { renames: false, ownDirections: false }],
  ])("opens for English's %s grant, with only its own controls", async (capability, expected) => {
    viewer.grants = [{ lang: "enUS", capability }];
    expect(await controls()).toEqual({ readOnly: true, ...expected });
  });

  it("gives the site admin every control", async () => {
    viewer.role = "admin";
    expect(await controls()).toEqual({ readOnly: false, renames: true, ownDirections: true });
  });

  it("is not found without a grant in the language", async () => {
    viewer.grants = [{ lang: "deDE", capability: "admin" }];
    await expect(controls()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });

  it("opens for a text maintainer in none of several teams, without a team's own directions", async () => {
    const npcId = 900_000_000 + Math.floor(Math.random() * 99_999_999);
    const second = await newTeamIn("enUS", false);
    try {
      await upsertResolution("classic", {
        npcKind: "creature", npcId, npcName: null, race: "human", gender: "male", flavor: "standard",
        provenance: "corpus", confirmed: true, doubtful: false, modelFileId: null, sex: null,
        creatureType: null, build: null, note: null, resolvedBy: null,
      });
      await asSystem.query(
        `insert into "npc_direction_locale" ("teamId", "lang", "npcKind", "npcId", "direction")
         values ($1, 'enUS', 'creature', $2, '[weary]')`,
        [await plainTeam("enUS"), npcId],
      );

      viewer.grants = [{ lang: "enUS", capability: "text" }];
      expect(await editor()).toMatchObject({ renames: true, anyLanguageDirection: false });

      viewer.grants = [{ lang: "enUS", capability: "edit" }];
      await expect(editor()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    } finally {
      await asSystem.query(`delete from "npc" where "npcId" = $1`, [npcId]);
      await dropTeam(second);
    }
  });
});
