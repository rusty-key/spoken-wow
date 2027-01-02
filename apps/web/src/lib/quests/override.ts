/**
 * A line's spoken text, rewritten by hand.
 *
 * Shapes and validation only, no node imports: the dialog checks a draft before sending it so
 * the message lands next to the field, and the route checks the copy that counts.
 *
 * An override replaces what is *spoken*. It cannot touch originalText, which is what names
 * the file and what the addon matches on - see the header of migration 0012.
 */
import type { Game } from "../game";
import type { Lang } from "../lang";
import { branchesOnPlayerGender, playerGenderSides, speakQuestTokens } from "../player-words";
import { INVALID_CHARS, hasInvalidChars } from "../text-gate";
import { VOICE_NAME_PATTERN } from "../voices/voices";

export type LineOverride = {
  file: string;
  lineId: string;
  text: string;
  updatedAt: string;
  updatedBy: string | null;
  /** The original's hash at the last save. Absent or null never counts as changed. */
  originalHash?: string | null;
};

export class OverrideError extends Error {}

/**
 * The longest line in the corpus is 529 characters. The ceiling is well clear of that and is
 * here to stop a paste, not to shape an edit: every character is billed, and a line long
 * enough to matter is a line that should have been split.
 */
export const MAX_OVERRIDE_LENGTH = 2000;

/**
 * What the dialog sends: an override's shape, whose text may also hold `$G` branches, which the
 * route writes to the moment's lines (quests/moment-rewrite.ts) rather than to this file.
 */
export function validateRewrite(input: unknown, lang: Lang, game?: Game): { file: string; lineId: string; text: string } {
  if (!input || typeof input !== "object") throw new OverrideError("expected an override object");
  const body = input as Record<string, unknown>;

  const file = body.file;
  if (typeof file !== "string" || !file.trim()) throw new OverrideError("file is required");

  const lineId = body.lineId;
  if (typeof lineId !== "string" || !lineId.trim()) throw new OverrideError("lineId is required");

  const text = body.text;
  if (typeof text !== "string") throw new OverrideError("text must be a string");
  const trimmed = text.trim();
  if (!trimmed) throw new OverrideError("text cannot be empty - remove the override instead");
  if (trimmed.length > MAX_OVERRIDE_LENGTH) {
    throw new OverrideError(`text is too long (${MAX_OVERRIDE_LENGTH} characters)`);
  }
  // The whole point of an override is to get a line past this gate, so letting one
  // reintroduce the characters it exists to remove would be a trap rather than a freedom.
  if (rewriteHasInvalidChars(trimmed, lang, game)) {
    throw new OverrideError(
      `text cannot contain any of ${INVALID_CHARS} outside a $g branch such as $glad:lass; - those are what make a line unvoiceable`,
    );
  }

  return { file: file.trim(), lineId: lineId.trim(), text: trimmed };
}

/** One file's override: a rewrite whose text is what that file says, with no `$G` left in it. */
export function validateOverride(input: unknown, lang: Lang, game?: Game): { file: string; lineId: string; text: string } {
  const draft = validateRewrite(input, lang, game);
  if (branchesOnPlayerGender(draft.text)) {
    throw new OverrideError(`text cannot contain any of ${INVALID_CHARS} - those are what make a line unvoiceable`);
  }
  return draft;
}

/**
 * Whether either reader's side of the text's `$G` branches holds what cannot be voiced. Text
 * keeps its tokens, so a voice maintainer starts from a line holding a `$N`.
 */
export function rewriteHasInvalidChars(text: string, lang: Lang, game?: Game): boolean {
  return playerGenderSides(text).some((side) => hasInvalidChars(speakQuestTokens(side, lang, null, game)));
}

const VOICE_SHAPE = new RegExp(`^${VOICE_NAME_PATTERN}$`);

/**
 * The files whose override a voice's file (`{file}-{voice}`, naming.ts variantFileName) takes
 * when it has none of its own, the winner first: a voice's line shares its line's text.
 *
 * The shortest stem wins, which is the longest voice: a voice is never mistaken for the tail of a
 * longer one. By shape rather than by the roster, so a voice an admin adds needs no reload here
 * and every caller stays synchronous.
 */
export function inheritedFiles(file: string): string[] {
  const stem = file.replace(/\.mp3$/, "");
  const files: string[] = [];
  for (let at = stem.indexOf("-"); at > 0; at = stem.indexOf("-", at + 1)) {
    if (VOICE_SHAPE.test(stem.slice(at + 1))) files.push(`${stem.slice(0, at)}.mp3`);
  }
  return files;
}

/** A file's override, or else the one it inherits. */
export function overrideOf<T = LineOverride>(overrides: Map<string, T>, file: string): T | undefined {
  const own = overrides.get(file);
  if (own) return own;
  for (const from of inheritedFiles(file)) {
    const line = overrides.get(from);
    if (line) return line;
  }
  return undefined;
}
