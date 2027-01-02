// The one rule for a line's original text: it holds only what the player reads. How the line is
// said, a cue (`[calm]`) or another voice (`_orc-male-standard_`), goes in the team's override,
// which is spoken and never shown. Every save and every release asks this file, so what one lets
// through the other does too.
//
// CLIENT-SAFE: the edit dialogs ask it before they send.

import { unreadTokens } from "./player-words.mjs";

/** The shape of a voice's name, as the site's VOICE_NAME_PATTERN (original-text.test.ts compares them). */
export const VOICE_NAME = "[a-z0-9]+(?:-[a-z0-9]+)*";

const MARKER = String.raw`(?<!\w)_${VOICE_NAME}_(?!\w)`;
/** A cue, closed or with its `]` lost. A cue holds no line break. */
const BRACKET = String.raw`\[[^\[\]\n]*\]?`;
/** An item's or quest's name in a client link, `|Hitem:…|h[Name]|h`, which the game prints bracketed. */
const LINK = String.raw`\|h\[[^\[\]\n]*\]\|h`;
const DIRECTION = new RegExp(`(?<link>${LINK})|(?<marker>${MARKER})|(?<bracket>${BRACKET})`, "gu");

const spans = (text, kind) =>
  [...String(text ?? "").matchAll(DIRECTION)]
    .filter((match) => match.groups[kind] !== undefined)
    .map((match) => ({ start: match.index, end: match.index + match[0].length, found: match[0] }));

/**
 * The directions in `text`, in order: `{ start, end, found }`.
 *
 * @param game what the game itself says here: the English line, and the words a client showed or
 *   the world database has in this language. Blizzard writes a few square brackets of its own
 *   ("[The words below were quickly scrawled…]"), so a line may have as many as any of these has.
 *   Which ones they are is not knowable from a translation; Blizzard's are sentences and a cue is
 *   a word or two, so the longest are taken for its own.
 */
export function directions(text, game = []) {
  const brackets = spans(text, "bracket");
  const own = Math.max(0, ...game.map((words) => spans(words, "bracket").length));
  const blizzards = new Set([...brackets].sort((a, b) => b.found.length - a.found.length).slice(0, own));
  return [...spans(text, "marker"), ...brackets.filter((span) => !blizzards.has(span))].sort((a, b) => a.start - b.start);
}

/**
 * What breaks the rule in `text`, or null: `{ directions, tokens }`, each as written. A damaged token
 * the game's own text has too is the game's: nobody here can say what it should have been, and a
 * line that holds one is refused by the text gate until somebody repairs it.
 */
export function originalFaults(text, lang, { game = [], of } = {}) {
  const found = directions(text, game).map((span) => span.found);
  // Without case, which the client ignores in a token: a translator writes the game's `$nath` as `$Nath`.
  const own = new Set(game.flatMap((words) => unreadTokens(words ?? "", lang, of)).map((token) => token.toLowerCase()));
  const tokens = unreadTokens(text ?? "", lang, of).filter((token) => !own.has(token.toLowerCase()));
  return found.length || tokens.length ? { directions: found, tokens } : null;
}

/** An opening quote or bracket: the word after the direction follows it with no space. */
const OPENS = /(?:^|\s)["'“„«(¿¡]+$/u;

/** `text` with its directions taken out, each with one of the spaces or the empty line it stood in. */
export function withoutDirections(text, game = []) {
  let out = "";
  let at = 0;
  for (const { start, end } of directions(text, game)) {
    out += text.slice(at, start);
    at = end;
    const atLineStart = out === "" || out.endsWith("\n");
    const gap = /^[^\S\n]*/.exec(text.slice(at))[0].length;
    if (atLineStart || /\s$/.test(out) || OPENS.test(out)) at += gap;
    else if (/^[^\S\n]*(?:\n|$)/.test(text.slice(at))) at += gap;
    if (atLineStart && (out === "" || out.endsWith("\n\n"))) at += /^\n*/.exec(text.slice(at))[0].length;
  }
  return (out + text.slice(at)).replace(/[^\S\n]+(?=\n|$)/g, "").trim();
}
