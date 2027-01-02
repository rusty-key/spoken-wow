/**
 * What a line says where the game would say the reader's name, class or race.
 *
 * Blizzard writes `$N`, `$C` and `$R` into quest text and the client puts the player's own
 * words there. A recording is one file for everybody, so it says a word that fits anybody.
 * Text keeps its tokens as stored, in every language, and this puts the language's word in at
 * the point the text is judged and sent: the gate, the request and the staleness hash all see
 * the same string. Kept out of the rows on purpose: a line reaches the tables from the dump,
 * from another source for Portuguese, from a player and from a translator, and one place to
 * substitute covers all of them without rewriting any of them;
 * the words themselves are a native speaker's call, and changing one reaches every line at once
 * (and marks its takes stale, which is what they then are).
 *
 * The languages a game client runs in keep default words here. A language's row, which each
 * game's text maintainers edit on the site for their own (WORDS_COLUMNS), wins over them, and
 * is a team's language's only words; it must be registered before the text is spoken.
 *
 * ruRU wraps a token in the client's declension escape, `|3-6($c)`: the client prints the class
 * in grammatical case 6. A reader's `cases` give the word for each case; a case with none keeps
 * the whole escape, so the gate refuses the line rather than voice "|3-6(путник)". Spoken's own
 * ruRU words carry the cases its text uses.
 *
 * About nine tokens in ten are the reader being addressed ("Gut gemacht, $C."), where any
 * "adventurer" reads naturally. The rest read as awkwardly as the English does and are fixed
 * per line by a translator.
 *
 * A token glued to a following letter ("$Nama", ruRU's broken "$nдруг:подруга") is left
 * alone, so the text gate still refuses the line: substituting would voice "adventurerama".
 * Two glued s are exceptions: German's genitive ("Legion $Ns"), spoken as the word's own
 * genitive, and French's class plural ("les $cs"), spoken as the word's own plural.
 *
 * CLIENT-SAFE: the explorer asks the text gate, and the gate asks this.
 */
import { DEFAULT_GAME } from "./games.mjs";

/**
 * `name` stands for $N and $C, `race` for $R, lowercase as they read mid-sentence.
 * `nameGenitive` is what a $N or $C with a glued "s" says, in a language whose templates write
 * one; the feminine German genitive takes no s. `classPlural` is what a $C with a glued "s" says
 * where that s is a plural, as frFR's "$cs" is: the game prints the class with the s on.
 * `raceWeak` is German's race word after a definite article, where an adjective used as a noun
 * declines weak ("der Reisende", not "der Reisender"); with an `n` on, it is every case but the
 * nominative ("dem Reisenden", "einer Reisenden").
 *
 * The feminine form is what a line's female variant says: where the English line branches on
 * $G, the translation is imported twice, `playerGender` "m" and "f", and the addon plays the
 * one matching the reader. Every other line is one file for both, and its words are the
 * masculine ones, which is what Blizzard's own translations default to around them
 * ("vous êtes venu").
 */
const WORDS = {
  enUS: {
    m: { name: "adventurer", race: "traveler" },
    f: { name: "adventurer", race: "traveler" },
    quantity: "an order of",
  },
  deDE: {
    m: { name: "Abenteurer", race: "Reisender", nameGenitive: "Abenteurers", raceWeak: "Reisende" },
    f: { name: "Abenteurerin", race: "Reisende", nameGenitive: "Abenteurerin", raceWeak: "Reisende" },
  },
  esES: { m: { name: "aventurero", race: "viajero" }, f: { name: "aventurera", race: "viajera" } },
  esMX: { m: { name: "aventurero", race: "viajero" }, f: { name: "aventurera", race: "viajera" } },
  frFR: {
    m: { name: "aventurier", race: "voyageur", classPlural: "aventuriers" },
    f: { name: "aventurière", race: "voyageuse", classPlural: "aventurières" },
  },
  ptBR: {
    m: { name: "aventureiro", race: "viajante" },
    f: { name: "aventureira", race: "viajante" },
    quantity: "algumas unidades de",
  },
  // The cases its text uses: |3-1 genitive ("Для |3-1($c)"), |3-3 accusative ("встретить |3-3($r)"),
  // |3-6 in address ("Приветствую, |3-6($C)").
  ruRU: {
    m: {
      name: "путник",
      race: "странник",
      cases: {
        1: { name: "путника", race: "странника" },
        3: { name: "путника", race: "странника" },
        6: { name: "путник", race: "странник" },
      },
    },
    f: {
      name: "путница",
      race: "странница",
      cases: {
        1: { name: "путницы", race: "странницы" },
        3: { name: "путницу", race: "странницу" },
        6: { name: "путница", race: "странница" },
      },
    },
  },
  koKR: { m: { name: "모험가", race: "여행자" }, f: { name: "모험가", race: "여행자" } },
  zhCN: { m: { name: "冒险者", race: "旅行者" }, f: { name: "冒险者", race: "旅行者" } },
  zhTW: { m: { name: "冒險者", race: "旅行者" }, f: { name: "冒險者", race: "旅行者" } },
};

/** The client's declension escape, `|3-6(`, whose case has no word when it reaches the gate. */
export const DECLENSION = /\|3-\d+\(/;

/** A `|` that opens an escape: not the second of a literal `||`. */
const ESCAPE_PIPE = String.raw`(?<!\|)\|`;

/**
 * Any escape the client resolves as it prints a line: a declension, Korean's particle `|1이;가;`,
 * French's `|2`, ruRU's plural `|4пару:пары:пар;`, a line break `|n`, a colour `|cff…|r`. One
 * left in is read out as written. `||` is the client's own literal pipe.
 */
export const CLIENT_ESCAPE = new RegExp(String.raw`${ESCAPE_PIPE}[\dA-Za-z]`);

/** A column a game, so one game's maintainers never change the other's words. */
const WORDS_COLUMNS = { classic: "playerWords", retail: "retailPlayerWords" };

export function playerWordsColumn(game) {
  if (!Object.hasOwn(WORDS_COLUMNS, game)) throw new Error(`${game} is not a game`);
  return `"${WORDS_COLUMNS[game]}"`;
}

// The words in each language's row, by game and code, built-ins included. On globalThis because
// the site loads this module once per bundle layer.
const registeredKey = Symbol.for("spoken.playerWords");
const registered = (globalThis[registeredKey] ??= { byGame: new Map() });
const registeredWords = (lang, game) => registered.byGame.get(game)?.get(lang);

/** Whether Spoken has default words for `lang`, which a row's words replace. */
export function hasBuiltinPlayerWords(lang) {
  return Object.hasOwn(WORDS, lang);
}

export function hasRegisteredPlayerWords(lang, game = DEFAULT_GAME) {
  return registeredWords(lang, game) !== undefined;
}

export function builtinPlayerWordsOf(lang) {
  return hasBuiltinPlayerWords(lang) ? WORDS[lang] : null;
}

/** Whether `words` say what Spoken's own words for `lang` say. */
export function isBuiltinPlayerWords(lang, words) {
  const builtin = builtinPlayerWordsOf(lang);
  return builtin !== null && samePlayerWords(words, builtin);
}

/** Whether two sets of words say the same, once trimmed and stripped of empty words. */
export function samePlayerWords(a, b) {
  return JSON.stringify(validPlayerWords(a)) === JSON.stringify(validPlayerWords(b));
}

/** What `game`'s recordings in `lang` say, Classic's where no game is named. */
export function playerWordsOf(lang, game = DEFAULT_GAME) {
  return registeredWords(lang, game) ?? builtinPlayerWordsOf(lang);
}

/** Replaces every registered language's words in `game`: `entries` is [code, words] pairs, words as stored. */
export function registerPlayerWords(entries, game = DEFAULT_GAME) {
  const byLang = new Map();
  for (const [lang, words] of entries) {
    const valid = validPlayerWords(words);
    if (valid) byLang.set(lang, valid);
  }
  registered.byGame.set(game, byLang);
}

/** The database's words of `game` as `code, JSON text` rows, for a build outside the site to register. */
export const playerWordsSql = (game) =>
  `select "code", ${playerWordsColumn(game)}::text from "language" where ${playerWordsColumn(game)} is not null`;

/** Registers playerWordsSql's rows, as [code, JSON text] pairs. */
export function registerPlayerWordRows(rows, game = DEFAULT_GAME) {
  registerPlayerWords(rows.map(([code, json]) => [code, JSON.parse(json)]), game);
}

export const WORD_LIMIT = 40;
const REQUIRED = ["name", "race"];
const OPTIONAL = ["nameGenitive", "classPlural", "raceWeak"];
const CASE = /^[1-9]$/;

function validWord(value) {
  if (typeof value !== "string") return null;
  const word = value.trim().normalize("NFC");
  // A `$` would be read as a token again; a word ending a branch would break one.
  if (!word || word.length > WORD_LIMIT || /[$:;\n]/.test(word)) return null;
  return word;
}

function validForms(value) {
  if (!value || typeof value !== "object") return null;
  const forms = {};
  for (const key of REQUIRED) {
    const word = validWord(value[key]);
    if (!word) return null;
    forms[key] = word;
  }
  for (const key of OPTIONAL) {
    const word = optionalWord(value[key]);
    if (word === null) return null;
    if (word) forms[key] = word;
  }
  if (value.cases != null) {
    const cases = validCases(value.cases);
    if (cases === null) return null;
    if (cases) forms.cases = cases;
  }
  return forms;
}

/** `{ "1": { name?, race? }, ... }` without its empty words: undefined when none is left, null when invalid. */
function validCases(value) {
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const cases = {};
  for (const n of Object.keys(value).sort()) {
    if (!CASE.test(n) || !value[n] || typeof value[n] !== "object") return null;
    const declined = {};
    for (const key of REQUIRED) {
      const word = optionalWord(value[n][key]);
      if (word === null) return null;
      if (word) declined[key] = word;
    }
    if (Object.keys(declined).length) cases[n] = declined;
  }
  return Object.keys(cases).length ? cases : undefined;
}

/** An optional word: undefined when absent or empty, null when unspeakable. */
function optionalWord(value) {
  return value == null || value === "" ? undefined : validWord(value);
}

/**
 * Words as `{ m: { name, race, nameGenitive?, classPlural?, cases? }, f: {...}, quantity? }`,
 * trimmed, or null when any is missing, empty, longer than WORD_LIMIT, or holds a `$`, `:`, `;` or
 * line break, or a case is not a digit 1 to 9.
 * `quantity` is what a Craftsman's Writ's `$2oa` says.
 */
export function validPlayerWords(value) {
  if (!value || typeof value !== "object") return null;
  const m = validForms(value.m);
  const f = validForms(value.f);
  const quantity = optionalWord(value.quantity);
  if (!m || !f || quantity === null) return null;
  return quantity ? { m, f, quantity } : { m, f };
}

/** German capitalises every noun; the rest only at the start of a sentence. */
const ALWAYS_CAPITAL = new Set(["deDE"]);
// English quest text capitalises as the token is written: `$N` says "Adventurer" wherever it stands
// and `$n` "adventurer", even opening a sentence. Its takes were made from text written that way,
// so any other rule would mark them stale. English book pages were voiced by position, and keep it.
const TOKEN_CASE = new Set(["enUS"]);

// A letter that glues to a token. Chinese and Japanese write no spaces at all, and Korean
// attaches its particles ("$N님"), so a character of theirs after a token is the next word,
// not the same one.
export const GLUED = String.raw`(?![\p{sc=Han}\p{sc=Hangul}\p{sc=Hiragana}\p{sc=Katakana}])\p{L}`;
// Not followed by a glued letter: see "glued" above.
// Not inside a declension escape: one without its case's word must keep its `$` for the gate.
const UNDECLINED = String.raw`(?<!${DECLENSION.source})`;
/** A token of `letters`, captured, neither glued nor inside a declension escape. */
const tokenSource = (letters) => String.raw`${UNDECLINED}\$([${letters}])(?!${GLUED})`;
const TOKEN = new RegExp(tokenSource("NnCcRr"), "gu");
/** Which of a reader's words a token says. */
const wordKey = (token) => (token.toUpperCase() === "R" ? "race" : "name");
const capital = (word) => word[0].toUpperCase() + word.slice(1);
// English quest text says a glued token too: its takes say "adventurerama" for "$Nama".
const ANY_PLAYER_TOKEN = new RegExp(String.raw`${UNDECLINED}\$([NnCcRr])`, "gu");
const DECLINED = /\|3-(\d+)\(\$([NnCcRr])\)/g;
// Not $R: "des Reisenden" is no glued s, so "$Rs" stays refused.
const TOKEN_GENITIVE = new RegExp(String.raw`${UNDECLINED}\$([NnCc])s(?!\p{L})`, "gu");
// Not $N or $R: the class is the only glued plural seen in frFR text. Not before an apostrophe
// either: "$cs'il" is "$c s'il" with its space lost, not a plural.
const TOKEN_CLASS_PLURAL = new RegExp(String.raw`${UNDECLINED}\$([Cc])s(?![\p{L}'’])`, "gu");
// $gmale:female; and ruRU's $gmale:female:c; whose third field names the token the
// adjective agrees with. The import resolves the two-field form already; the three-field
// form slips past its pattern and arrives here. No branch ends a sentence: one whose `;` was
// lost would otherwise run on to a later sentence's `;` and drop the words between unheard.
const ENDS = ".!?…。！？";
const FIELD = String.raw`[^:;${ENDS}\n]`;
/** A branch's two fields between `colons` and closed by `semis`, and ruRU's optional third field where `third`. */
function branch(colons, semis, third) {
  const field = `[^${colons}${semis}${ENDS}\n]`;
  const thirdField = third ? String.raw`(?:[${colons}]${field}*)?` : "";
  return String.raw`\s*(${field}+?)\s*[${colons}]\s*(${field}+?)\s*${thirdField}[${semis}]`;
}
const BRANCH = branch(":", ";", true);
// $u is the same branch: ptBR's templates write it, and deDE's Forever quests.
const GENDER = new RegExp(String.raw`\$[GgUu]` + BRANCH, "g");
// Forever's deDE gossip also writes $u with its separators swapped, "$uBürger;Bürgerin:", male
// first all the same. Neither field may hold the other's separator, so a normal branch never
// reads as one. Its `;` stands between two letters, where a sentence's own `;` and a normal
// branch's end are followed by a space or a mark: a $u that lost its `:` would otherwise read
// on to a later colon and drop the words between unheard.
const SWAPPED = new RegExp(String.raw`\$[Uu]\s*(${FIELD}+?)(?<=\p{L});(?=\p{L})(${FIELD}+?)\s*:`, "gu");
const HAS_GENDER = new RegExp(`${GENDER.source}|${SWAPPED.source}`, "u");
// Two damaged branches the translations write, spoken but never counted as branching: the line
// keeps one file for both readers, as it does today. zhCN and zhTW write the separators full width
// ("$G男孩：女孩；"). ruRU, zhCN and zhTW lose the `g` ("$готов:готова;", "$小伙子:小姑娘;"), which
// only a letter outside the Latin alphabet tells apart from a token; ruRU's then often loses its
// `;` too, and its female field ends with the word. Han, written without spaces, keeps needing it.
const FULL_WIDTH = new RegExp(String.raw`\$[GgUu]` + branch(":：", ";；", false), "gu");
const LOST_G = /\$(?![A-Za-z\d$])([\p{L}\p{M}-]+)\s*[:：]\s*([\p{L}\p{M}-]+?)(?:\s*[;；]|(?<!\p{sc=Han})(?![\p{L}\p{M}-]))/gu;
// TBC Anniversary and Forever send some lines with the token's $ doubled ("$$N, …"), which the
// client reads as the token itself. Left doubled, a genitive "$$Ns" would say "$Abenteurers".
const DOUBLED = new RegExp(String.raw`\$\$(?=[NnCcRr](?!${GLUED})|[NnCc]s(?!\p{L}))`, "gu");
// Whatever may stand between a sentence's end and its first word: space, a line break, an
// opening quote or Spanish's inverted marks.
const SENTENCE_START = new RegExp(String.raw`(?:^|[${ENDS}]|\n)[\s"'«„“¡¿]*$`, "u");

// A Craftsman's Writ asks for `$2oa` of an item: a count the client fills in from the quest's
// objective, which no recording can know. Each language says "some" in words that keep the
// sentence's grammar. ruRU writes the noun phrase twice, "мундира:мундиров", as the count's
// two plural forms, the second having as many words as the first; its "несколько" takes the
// second. ptBR writes a glued "x" ("5x Tisana"). Every other language says its words'
// `quantity`; one with none keeps the token, so the gate still refuses the line.
const QUANTITY = /\$\d+oax?\s+/g;
const RU_FORMS = /\$\d+oa\s+([^\s:]+(?:\s+[^\s:]+)*):((?:\s*[^\s,.;:!?]+)+)/g;

function speakQuantities(text, lang, forms) {
  if (lang === "ruRU") {
    return text.replace(RU_FORMS, (whole, few, rest) => {
      const count = few.split(/\s+/).length;
      const words = rest.trim().split(/\s+/);
      if (words.length < count) return whole;
      const many = words.slice(0, count).join(" ");
      const after = words.slice(count).join(" ");
      return `несколько ${many}${after ? ` ${after}` : ""}`;
    });
  }
  return forms.quantity ? text.replace(QUANTITY, `${forms.quantity} `) : text;
}

/** Whether a text branches on the player's gender, and so is two lines rather than one. */
export function branchesOnPlayerGender(text) {
  return HAS_GENDER.test(text);
}

const ANY_TOKEN = /\$\$?([NnCcRr])/g;
const ANY_GENDER = new RegExp(HAS_GENDER.source, "gu");

function writtenTokens(text) {
  const counts = { N: 0, C: 0, R: 0 };
  for (const [, token] of text.matchAll(ANY_TOKEN)) counts[token.toUpperCase()] += 1;
  return counts;
}

/**
 * The player tokens `lang` speaks in a text: `G`, its gender branches, and for each reader (`m`,
 * `f`) the `N`, `C` and `R` that speakPlayerTokens replaces on that reader's side. A token the
 * gate refuses ("$Nama") is not one. Correction acceptance compares these to find what a client
 * filled in for one reader; a language with no words counts its branches only.
 */
export function playerTokenCounts(text, lang, game = DEFAULT_GAME) {
  const sides = playerGenderSides(text);
  const spoken = (side, gender) => {
    const written = writtenTokens(sides[side]);
    const left = writtenTokens(speakPlayerTokens(text, lang, gender, game));
    return { N: written.N - left.N, C: written.C - left.C, R: written.R - left.R };
  };
  return { G: text.match(ANY_GENDER)?.length ?? 0, m: spoken(0, "m"), f: spoken(1, "f") };
}

/** The text as a male and a female reader read it, every `$G` branch taken to its side. */
export function playerGenderSides(text) {
  return [text.replace(GENDER, "$1").replace(SWAPPED, "$1"), text.replace(GENDER, "$2").replace(SWAPPED, "$2")];
}

/**
 * The text with its player tokens in the two forms the addon fills (Utils:FillPlayerTokens): `$N`
 * and `$gmale:female;`. A doubled `$$`, `$u`, its swapped separators and ruRU's third field are not.
 */
export function writtenPlayerTokens(text) {
  return text.replace(DOUBLED, "$").replace(GENDER, "$$g$1:$2;").replace(SWAPPED, "$$g$1:$2;");
}

/**
 * The text as it is spoken in `lang`, by a reader of `playerGender` where the line has one. A book
 * page's; a quest line's is speakQuestTokens'.
 */
export function speakPlayerTokens(text, lang, playerGender = null, game = DEFAULT_GAME) {
  return speak(text, lang, playerGender, game, false);
}

/** speakPlayerTokens for a quest line, whose English capitalises as the token is written and says a glued one. */
export function speakQuestTokens(text, lang, playerGender = null, game = DEFAULT_GAME) {
  return speak(text, lang, playerGender, game, TOKEN_CASE.has(lang));
}

// For a language with no words: which tokens can be read does not wait for somebody to choose them.
const STAND_IN = (() => {
  const word = { name: "x", race: "x" };
  const cases = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [n, word]));
  const forms = { ...word, nameGenitive: "x", classPlural: "x", cases };
  return { m: forms, f: forms, quantity: "x" };
})();
/** `$2113w` and `$2oa`: numbers only the client knows, which Blizzard writes and nobody mistypes. */
const COUNTED = /\$\d+[A-Za-z]+/g;
const LEFT = new RegExp(String.raw`${DECLENSION.source}\$[^)\n]*\)?|\$[^\s.,!?;。，！？；]{0,40}`, "gu");

/**
 * The tokens nothing can read as written, for either reader: `$gdigno:digna` with its `;` lost,
 * `$g!`, `|3-7($r)`. What they leave behind is shown to the player raw.
 */
export function unreadTokens(text, lang, game = DEFAULT_GAME) {
  const forms = playerWordsOf(lang, game) ?? STAND_IN;
  const left = ["m", "f"].flatMap((reader) => {
    const read = speak(text, lang, reader, game, TOKEN_CASE.has(lang), forms);
    return read.replace(COUNTED, "").match(LEFT) ?? [];
  });
  return [...new Set(left)];
}

// The client prints `|n` as a line break, and `|cAARRGGBB…|r` as the same words in a colour.
// esES's and esMX's quest text end lines with `|n`.
const LINE_BREAK = new RegExp(String.raw`${ESCAPE_PIPE}n`, "g");
const COLOUR = new RegExp(String.raw`${ESCAPE_PIPE}c[\dA-Fa-f]{8}([^|]*)\|r`, "g");

// The plural escape after a number, `1 |4пару:пары:пар;`: the client prints the form the number
// takes in the line's language: one, few and many for three forms, one and the rest for two.
const PLURAL = new RegExp(String.raw`(\d+)(\s*)${ESCAPE_PIPE}4([^;|\n]*);`, "g");
const PLURAL_INDEX = { one: 0, few: 1, many: 2 };
const pluralRules = new Map();

function speakPlurals(text, lang) {
  return text.replace(PLURAL, (whole, count, space, written) => {
    const forms = written.split(":");
    if (forms.length !== 2 && forms.length !== 3) return whole;
    const bcp47 = lang.replace(/^([a-z]{2})([A-Z]{2})$/, "$1-$2");
    if (!pluralRules.has(bcp47)) pluralRules.set(bcp47, new Intl.PluralRules(bcp47));
    const category = pluralRules.get(bcp47).select(Number(count));
    const at = forms.length === 2 ? (category === "one" ? 0 : 1) : (PLURAL_INDEX[category] ?? 2);
    return `${count}${space}${forms[at]}`;
  });
}

function speak(text, lang, playerGender, game, byToken, forms = playerWordsOf(lang, game)) {
  text = speakPlurals(text.replace(LINE_BREAK, "\n").replace(COLOUR, "$1"), lang);
  if (!forms) return text;
  text = speakQuantities(text, lang, forms);
  const reader = playerGender === "f" ? "f" : "m";
  const words = forms[reader];
  const cased = (word, at, whole, token) => {
    if (byToken) return token === token.toUpperCase() ? capital(word) : word;
    return ALWAYS_CAPITAL.has(lang) || SENTENCE_START.test(whole.slice(0, at)) ? capital(word) : word;
  };

  const side = reader === "f" ? "$2" : "$1";
  let spoken = text.replace(DOUBLED, "$").replace(GENDER, side).replace(SWAPPED, side);
  spoken = spoken.replace(FULL_WIDTH, side).replace(LOST_G, side);
  if (lang === "koKR") spoken = spoken.replace(GLUED_PARTICLE, gluedParticleEscape);
  spoken = elide(spoken, lang, words);
  if (lang === "deDE") spoken = declineGermanRace(spoken, words, reader, cased);
  spoken = spoken.replace(DECLINED, (whole, n, token, at, all) => {
    const word = words.cases?.[n]?.[wordKey(token)];
    return word ? cased(word, at, all, token) : whole;
  });
  const genitive = words.nameGenitive;
  if (genitive) {
    spoken = spoken.replace(TOKEN_GENITIVE, (_, token, at, whole) =>
      cased(genitive, at, whole, token),
    );
  }
  const plural = words.classPlural;
  if (plural) {
    spoken = spoken.replace(TOKEN_CLASS_PLURAL, (_, token, at, whole) => cased(plural, at, whole, token));
  }
  spoken = spoken.replace(byToken ? ANY_PLAYER_TOKEN : TOKEN, (_, token, at, whole) =>
    cased(words[wordKey(token)], at, whole, token),
  );
  return speakDe(speakParticles(spoken));
}

// French's `|2`, written before a word ("la légion |2 $n", "|2orc"): the client prints "de " before
// a consonant and "d'" before a vowel, so it can only be chosen once the token is a word.
const DE = new RegExp(String.raw`${ESCAPE_PIPE}2\s*(?=(\p{L}))`, "gu");
const VOWEL = /^[aeiouyàâäéèêëîïôöùûüÿœæ]/iu;

function speakDe(text) {
  return text.replace(DE, (_, next) => (VOWEL.test(next) ? "d'" : "de "));
}

// A word before a token was written for whatever word the token became, and French and Italian
// elide it before a vowel: "le $c" is "l'aventurier", "una $c" is "un'avventuriera". Each maps a
// word to what it becomes there; one ending in a space stays a separate word ("ce" is "cet ").
// An `h` stays a consonant: whether it elides depends on the word, as with `|2`.
const ELISIONS = {
  frFR: {
    le: "l'", la: "l'", de: "d'", que: "qu'", jusque: "jusqu'", lorsque: "lorsqu'", puisque: "puisqu'",
    du: "de l'", au: "à l'", ce: "cet ", ma: "mon ", ta: "ton ", sa: "son ",
  },
  itIT: {
    il: "l'", lo: "l'", la: "l'", una: "un'", del: "dell'", dello: "dell'", della: "dell'",
    al: "all'", allo: "all'", alla: "all'", nel: "nell'", nello: "nell'", nella: "nell'",
    dal: "dall'", dallo: "dall'", dalla: "dall'", sul: "sull'", sullo: "sull'", sulla: "sull'",
    quel: "quell'", quello: "quell'", quella: "quell'", questo: "quest'", questa: "quest'",
    bello: "bell'", bella: "bell'", buona: "buon'",
  },
};
const ELIDED = Object.fromEntries(
  Object.entries(ELISIONS).map(([lang, table]) => [
    lang,
    new RegExp(String.raw`(?<![\p{L}'’])(${Object.keys(table).join("|")})\s+(?=${tokenSource("NnCcRr")})`, "giu"),
  ]),
);

// The German determiners after which $R's adjective-noun declines weak, by the reader's gender:
// the nominative after a definite one ("der Reisende") and every other case after any ("einem
// Reisenden", "der Reisenden" for a woman). "ein", "eine" and "die" leave the word as it is.
const WEAK_NOMINATIVE = { m: ["der", "dieser", "jener", "jeder", "welcher"], f: [] };
const ARTICLE_STEMS = ["ein", "kein", "mein", "dein", "sein", "ihr", "unser", "eur", "dies", "jen", "jed", "welch"];
const OBLIQUE = {
  m: ["dem", "den", "des", ...ARTICLE_STEMS.flatMap((stem) => [`${stem}em`, `${stem}en`, `${stem}es`])],
  f: ["der", ...ARTICLE_STEMS.map((stem) => `${stem}er`)],
};
// Up to two adjectives may stand between ("dem tapferen jungen $R"); they end in -e or -en.
const GERMAN_RACE = new RegExp(
  String.raw`(?<!\p{L})(\p{L}+)((?:\s+\p{Ll}+e[n]?){0,2}\s+)${tokenSource("Rr")}`,
  "gu",
);

function declineGermanRace(text, words, reader, cased) {
  const weak = words.raceWeak;
  if (!weak || !/\$[Rr]/.test(text)) return text;
  return text.replace(GERMAN_RACE, (whole, determiner, between, _token, at, all) => {
    const before = determiner.toLowerCase();
    const word = OBLIQUE[reader].includes(before) ? `${weak}n` : WEAK_NOMINATIVE[reader].includes(before) ? weak : null;
    if (!word) return whole;
    const tokenAt = at + determiner.length + between.length;
    return `${determiner}${between}${cased(word, tokenAt, all, "R")}`;
  });
}

function elide(text, lang, words) {
  const table = ELISIONS[lang];
  if (!table || !text.includes("$")) return text;
  return text.replace(ELIDED[lang], (whole, before, token) => {
    if (!VOWEL.test(words[wordKey(token)])) return whole;
    const elided = table[before.toLowerCase()];
    return before[0] === before[0].toLowerCase() ? elided : capital(elided);
  });
}

// Korean's particle escape, `$c|1이여;여;`: the client prints the first form after a syllable that
// ends in a consonant (a batchim) and the second after one that ends in a vowel, so it can only be
// chosen once the word before it is known.
const PARTICLE = new RegExp(String.raw`${ESCAPE_PIPE}1([^;|]*);([^;|]*);`, "g");
const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
// The final consonant ㄹ, which takes 로 rather than 으로 ("길로", not "길으로").
const RIEUL = 8;

/** The final consonant's index (1 to 27) of a Hangul syllable's code, 0 for one ending in a vowel or for any other character. */
function batchim(code = 0) {
  return code >= HANGUL_FIRST && code <= HANGUL_LAST ? (code - HANGUL_FIRST) % 28 : 0;
}

/** The form of a Korean particle after the character `code`, given its after-a-consonant and after-a-vowel forms. */
function particleAfter(code, afterConsonant, afterVowel) {
  const final = batchim(code);
  if (!final) return afterVowel;
  return final === RIEUL && afterConsonant.startsWith("으로") ? afterVowel : afterConsonant;
}

// koKR's translators also glue a particle straight onto a token, in the form a name ending in a
// consonant would take ("$N이", "$c을"). The word the token becomes may end in a vowel, which
// takes the other form ("모험가가"), so a glued particle is chosen as the escape's would be.
// Both forms of each, longest first, and only where the particle ends the word: "$N이다" is no 이.
export const PARTICLE_PAIRS = [
  ["이라고", "라고"], ["이라면", "라면"], ["이라도", "라도"], ["이라는", "라는"], ["으로서", "로서"],
  ["으로써", "로써"], ["이여", "여"], ["이라", "라"], ["이야", "야"], ["이나", "나"], ["이랑", "랑"],
  ["이며", "며"], ["이란", "란"], ["으로", "로"], ["이", "가"], ["을", "를"], ["은", "는"], ["과", "와"], ["아", "야"],
];
const PAIR_OF = new Map(PARTICLE_PAIRS.flatMap((pair) => pair.map((form) => [form, pair])));
const PARTICLE_FORMS = [...PAIR_OF.keys()].sort((a, b) => b.length - a.length).join("|");
const GLUED_PARTICLE = new RegExp(String.raw`(\$[NnCcRr])(${PARTICLE_FORMS})(?!\p{sc=Hangul})`, "gu");

function gluedParticleEscape(_, token, particle) {
  const [afterConsonant, afterVowel] = PAIR_OF.get(particle);
  return `${token}|1${afterConsonant};${afterVowel};`;
}

function speakParticles(text) {
  return text.replace(PARTICLE, (_, afterConsonant, afterVowel, at, whole) =>
    particleAfter(whole.codePointAt(at - 1), afterConsonant, afterVowel),
  );
}
