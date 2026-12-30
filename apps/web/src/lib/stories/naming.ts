/**
 * The ids and files of a story's lines, derived here and nowhere else. Frozen once minted: a
 * renamed file orphans its takes.
 *
 * A clip is one line in one teller's voice. It is named after the teller and not the voice, so
 * choosing another voice for a teller renames nothing.
 */

const STORY = "[a-z0-9]+(?:-[a-z0-9]+)*";
const KEY = "[a-z0-9]{8}";
const STORY_ID = new RegExp(`^${STORY}$`);
const LINE_ID = new RegExp(`^st:(${STORY}):(${KEY})(?::([a-z0-9]+)-(male|female))?$`);
const LINE_KEY = new RegExp(`^${KEY}$`);

const MAX_STORY_ID = 64;

/** Paths beside a story's own on the site and the API, and a folder every section's audio archive has. */
const RESERVED = new Set(["new", "audio", "generate", "tellers", "voicing", "regenerate", "recorded"]);

export function isStoryId(value: string): boolean {
  return value.length <= MAX_STORY_ID && STORY_ID.test(value) && !RESERVED.has(value);
}

export function isLineKey(value: unknown): value is string {
  return typeof value === "string" && LINE_KEY.test(value);
}

export function storyLineId(story: string, key: string): string {
  return `st:${story}:${key}`;
}

export function storyClipId(story: string, key: string, race: string, gender: string): string {
  return `${storyLineId(story, key)}:${race}-${gender}`;
}

/** Store-relative and extension-less. */
export function storyClipFile(story: string, key: string, race: string, gender: string): string {
  return `${story}/${key}-${race}-${gender}`;
}

type ParsedLine = {
  story: string;
  key: string;
  /** Null for the id of the line itself. */
  teller: { race: string; gender: "male" | "female" } | null;
};

export function parseStoryLineId(id: string): ParsedLine | null {
  const match = LINE_ID.exec(id);
  if (!match || !isStoryId(match[1])) return null;
  return {
    story: match[1],
    key: match[2],
    teller: match[3] ? { race: match[3], gender: match[4] as "male" | "female" } : null,
  };
}
