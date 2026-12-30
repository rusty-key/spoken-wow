/** Stories against a real Postgres: the locks and unique indexes are what keep two saves apart. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { systemRows, testUser } from "@/lib/teams/testing";

import {
  listStories,
  readStory,
  restoreStory,
  saveStory,
  setArchived,
  StoryConflict,
  StoryInvalid,
  StoryMissing,
  storyVersions,
} from "./store";
import { newStoryId, removeStories, storyInput } from "./testing";

let by: string;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  ({ id: by, cleanup } = await testUser("test-stories"));
});

afterAll(async () => {
  await removeStories();
  await cleanup();
  await closeDb();
});

const save = (id: string, input: unknown, expectedVersion: number | null = null, more: { dryRun?: boolean } = {}) =>
  saveStory({ id, input, expectedVersion, note: null, by, origin: "uploaded", ...more });

const keysOf = (story: Awaited<ReturnType<typeof readStory>>) =>
  story!.doc.parts.flatMap((part) => part.lines.map((line) => line.id));

const activityOf = (id: string) =>
  systemRows<{ kind: string }>(`select "kind" from "activity" where "source" = 'stories' and "subject" = $1`, [id]);

const known = async (id: string) =>
  (await systemRows<{ key: string }>(`select "key" from "story_line_key" where "storyId" = $1`, [id])).map((row) => row.key);

const refusal = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error("it was not refused");
};

describe("saveStory", () => {
  it("creates a story, its keys and one activity row", async () => {
    const id = newStoryId();
    const saved = await save(id, storyInput("One.", "Two."));
    expect(saved).toMatchObject({ wrote: true, created: true, kept: 0, added: 2, removed: 0, warnings: [] });
    expect(saved.story).toMatchObject({ id, version: 1, editedBy: by, archivedAt: null });
    expect(await readStory(id)).toEqual(saved.story);
    expect((await known(id)).sort()).toEqual(keysOf(saved.story).sort());
    expect(await activityOf(id)).toEqual([{ kind: "text.edited" }]);
  });

  it("refuses a version for a story that does not exist", async () => {
    expect(await refusal(save(newStoryId(), storyInput("One."), 3))).toMatchObject({ currentVersion: null });
  });

  it("refuses to replace a version its sender did not see", async () => {
    const id = newStoryId();
    await save(id, storyInput("One."));
    await save(id, storyInput("Two."), 1);
    for (const stale of [null, 1]) {
      const error = await refusal(save(id, storyInput("Three."), stale));
      expect(error).toBeInstanceOf(StoryConflict);
      expect(error).toMatchObject({ currentVersion: 2 });
    }
    expect((await readStory(id))!.doc.parts[0].lines[0]).toMatchObject({ say: "Two." });
  });

  it("lets one of two saves at once through", async () => {
    const id = newStoryId();
    const race = async (expected: number | null) => {
      const results = await Promise.allSettled([
        save(id, storyInput(`Left ${expected}.`), expected),
        save(id, storyInput(`Right ${expected}.`), expected),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: expect.any(StoryConflict) });
    };
    await race(null);
    await race(1);
  });

  it("writes nothing for the same story again", async () => {
    const id = newStoryId();
    await save(id, storyInput("One."));
    expect(await save(id, storyInput("One."), 1)).toMatchObject({ wrote: false, created: false, story: { version: 1 } });
    expect(await storyVersions(id)).toHaveLength(1);
    expect(await activityOf(id)).toHaveLength(1);
  });

  it("never gives a removed line's key away", async () => {
    const id = newStoryId();
    const [, removed] = keysOf((await save(id, storyInput("One.", "Two."))).story);
    const after = await save(id, storyInput("One.", "Three."), 1);
    expect(after).toMatchObject({ kept: 1, added: 1, removed: 1 });
    expect(keysOf(after.story)).not.toContain(removed);
    expect(await known(id)).toContain(removed);
  });

  it("changes nothing on a dry run", async () => {
    const id = newStoryId();
    expect(await save(id, storyInput("One."), null, { dryRun: true })).toMatchObject({ wrote: false, added: 1 });
    expect(await readStory(id)).toBeNull();
    expect(await known(id)).toEqual([]);
    expect(await activityOf(id)).toEqual([]);
  });

  it("reports a bad story without touching the one there", async () => {
    const id = newStoryId();
    const error = await refusal(save(id, storyInput("a|b")));
    expect(error).toBeInstanceOf(StoryInvalid);
    expect(error).toMatchObject({ problems: [{ path: "parts[0].lines[0]" }] });
    await save(id, storyInput("One."));
    const lines = [{ id: "zzzzzzzz", say: "One." }];
    expect(await refusal(save(id, { ...storyInput(), parts: [{ title: "One", lines }] }, 1))).toMatchObject({
      problems: [{ path: "parts[0].lines[0].id" }],
    });
  });

  it("warns of words another line already says, emotes aside", async () => {
    const [first, second] = [newStoryId(), newStoryId()];
    const shared = `Only ${first} says this.`;
    await save(first, storyInput(shared));
    const input = storyInput(shared, "Aye.", "Aye.");
    input.parts[0].lines.push({ emote: "nods." }, { emote: "nods." });
    const { warnings } = await save(second, input);
    expect(warnings.map((warning) => warning.path)).toEqual(["parts[0].lines[0]", "parts[0].lines[2]"]);
    expect(warnings[0].message).toContain(first);
    expect(warnings[1].message).toContain("parts[0].lines[1]");
  });
});

describe("restoreStory", () => {
  it("brings back a version, and its lines' own keys", async () => {
    const id = newStoryId();
    const first = keysOf((await save(id, storyInput("One.", "Two."))).story);
    await save(id, storyInput("One."), 1);
    expect(await restoreStory({ id, version: 1, by })).toMatchObject({ version: 1 });
    expect((await storyVersions(id)).map((v) => [v.version, v.isCurrent])).toEqual([[2, false], [1, true]]);
    const next = await save(id, storyInput("Two.", "One."), 1);
    expect(next.story.version).toBe(3);
    expect(keysOf(next.story)).toEqual([first[1], first[0]]);
  });

  it("does not know a version or a story that never was", async () => {
    const id = newStoryId();
    expect(await refusal(restoreStory({ id, version: 1, by }))).toBeInstanceOf(StoryMissing);
    await save(id, storyInput("One."));
    expect(await refusal(restoreStory({ id, version: 9, by }))).toBeInstanceOf(StoryMissing);
    expect(await refusal(setArchived({ id: newStoryId(), archived: true, by }))).toBeInstanceOf(StoryMissing);
  });
});

describe("setArchived", () => {
  it("hides the story and refuses changes until it is taken back", async () => {
    const id = newStoryId();
    await save(id, storyInput("One."));
    await setArchived({ id, archived: true, by });
    await setArchived({ id, archived: true, by });

    const listed = async (archived: boolean) => (await listStories({ archived })).some((story) => story.id === id);
    expect([await listed(false), await listed(true)]).toEqual([false, true]);
    expect(await refusal(save(id, storyInput("Two."), 1))).toBeInstanceOf(StoryConflict);
    expect(await refusal(restoreStory({ id, version: 1, by }))).toBeInstanceOf(StoryConflict);

    await setArchived({ id, archived: false, by });
    expect([await listed(false), await listed(true)]).toEqual([true, false]);
    expect((await activityOf(id)).map((row) => row.kind).sort()).toEqual(["story.archived", "story.unarchived", "text.edited"]);
  });
});

describe("listStories", () => {
  it("counts lines and the ones that are voiced", async () => {
    const id = newStoryId();
    const input = storyInput("One.", "Two.");
    input.parts[0].lines.push({ emote: "nods." });
    await save(id, input);
    expect((await listStories({ archived: false })).find((story) => story.id === id)).toEqual({
      id, title: "A Tale", teller: "any", places: [1413], version: 1, lines: 3, voicedLines: 2, archivedAt: null,
    });
  });
});

it("reads an old version, and none for a story that never was", async () => {
  const id = newStoryId();
  await save(id, storyInput("One."));
  await save(id, storyInput("Two."), 1);
  expect((await readStory(id, 1))!.doc.parts[0].lines[0]).toMatchObject({ say: "One." });
  expect(await readStory(id, 7)).toBeNull();
  expect(await readStory(newStoryId())).toBeNull();
});
