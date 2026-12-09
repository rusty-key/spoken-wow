import { describe, expect, it } from "vitest";

import { cueHint, cuesIn, textHints } from "./text-hints";

describe("textHints", () => {
  it("is empty for a line the gate voices", () => {
    expect(textHints("Seid gegrüßt, $uReisender:Reisende;. Die Legion $Ns wartet.", "deDE")).toEqual([]);
    expect(textHints("Thanks, $N.", "enGB")).toEqual([]);
    expect(textHints("Well done, $N!$B$BNow go.", "enUS")).toEqual([]);
  });

  it("names a token the gate cannot speak", () => {
    // q:98362:accept, its `g` lost, and q:97963:accept, its `;` lost.
    expect(textHints("Ihr seid $einen würdigen Schüler:eine würdige Schülerin;.", "deDE")).toEqual([
      "unspoken token $einen — won't be voiced",
    ]);
    expect(textHints("Ein $gAlchimist:Alchimistin in der Stadt", "deDE")).toEqual([
      "unspoken token $gAlchimist:Alchimistin — won't be voiced",
    ]);
    expect(textHints("Ein $gAlchimist:Alchimistin in der Stadt. Geht; schnell.", "deDE")).toEqual([
      "unspoken token $gAlchimist:Alchimistin — won't be voiced",
    ]);
    expect(textHints("Ein $gHeld:Heldin, sagt man. Ein $gHeld:Heldin, wirklich.", "deDE")).toEqual([
      "unspoken token $gHeld:Heldin, — won't be voiced",
    ]);
    expect(textHints("Bringt mir 5 <Federn.", "deDE")).toEqual(["unspeakable < or > — won't be voiced"]);
    expect(textHints("<Er nickt.> Gut, $N.", "deDE")).toEqual([]);
    // A direction's own spacing is never spoken, so it is no gap.
    expect(textHints("Gut <Er nickt .>, und <So  weiter> weiter <Er nickt>.", "deDE")).toEqual([]);
    expect(textHints("Bringt mir 5 <Federn, $einen Held.", "deDE")).toEqual([
      "unspoken token $einen — won't be voiced",
      "unspeakable < or > — won't be voiced",
    ]);
    expect(textHints("Bringt <Federn. <Er gibt $5w ab.>", "deDE")).toEqual(["unspeakable < or > — won't be voiced"]);
  });

  it("names a declension escape Player words has no case for, whole", () => {
    expect(textHints("Как |3-7($r).", "ruRU")).toEqual([
      "undeclined |3-7($r) — won't be voiced until Player words has its case",
    ]);
  });

  it("names a declension escape around a word as client-filled, since no case declines it", () => {
    // q:93319:complete, the contributor's class in place of $c.
    expect(textHints("Спасибо, |3-6(Охотник).", "ruRU")).toEqual([
      "client-filled |3-6(Охотник) — won't be voiced; put $c, $n or $r back inside",
    ]);
  });

  it("names any other client escape left in, which the voice would read out", () => {
    expect(textHints("Mira |Tx:0|t aquí.", "esMX")).toEqual(["client escape |Tx:0|t — won't be voiced"]);
    // q:4542:accept, whose `|c` lost its colour.
    expect(textHints("extraña.|c", "esMX")).toEqual(["client escape |c — won't be voiced"]);
  });

  it("flags the gap a gender branch resolved to nothing leaves", () => {
    // q:92703:complete.
    expect(textHints("…danken kann, . Ich habe gefunden.", "deDE")).toEqual([
      "gap before punctuation — a gender branch may be missing",
    ]);
    expect(textHints("Ich habe  gefunden.", "deDE")).toEqual([
      "double space — a gender branch may be missing",
    ]);
    expect(textHints("…danken kann, . Ich habe  gefunden.", "deDE")).toEqual([
      "gap before punctuation — a gender branch may be missing",
      "double space — a gender branch may be missing",
    ]);
    // q:92881:complete, its branch left as a no-break space.
    expect(textHints("die\u00a0 wie Ihr sie bieten kann.", "deDE")).toEqual([
      "double space — a gender branch may be missing",
    ]);
    expect(textHints("Vraiment ? Allez !", "frFR")).toEqual([]);
    // q:92110:accept: an ellipsis, not a gap.
    expect(textHints("Hm ... vielleicht Murlocaugen?", "deDE")).toEqual([]);
    expect(textHints("Hmm. . .it says here. . . for the", "enUS")).toEqual([]);
    // Blizzard's own spacing after a sentence's end.
    expect(textHints("You've been busy!  I can't wait.  Go.", "enUS")).toEqual([]);
    // q:299:complete and q:12:accept.
    expect(textHints('"Chained Beneath the Land."  This is the', "enUS")).toEqual([]);
    expect(textHints("but one goal:  To defend", "enUS")).toEqual([]);
  });

  it("names a sound or a manner that reaches the voice as a cue in the language's own words", () => {
    // q:3542:progress and q:2939:complete.
    expect(cuesIn("어이구... <딸꾹>... 이게 웬일이야? <딸꾹>!", "koKR")).toEqual(["<딸꾹>"]);
    expect(cuesIn("<중얼거리며>... 그 친군 항상", "koKR")).toEqual(["<중얼거리며>"]);
    // A scene the narrator reads is no cue.
    expect(cuesIn("<생각에 잠기는 엘로 이본로크...>", "koKR")).toEqual([]);
    // English is written in English cues already.
    expect(cuesIn("Well... <hic>... isn't this a surprise?", "enUS")).toEqual([]);
    // A note beside the verdict (checks.ts), not a fault the text hints name.
    expect(textHints("<nickt> Gut.", "deDE")).toEqual([]);
    expect(cueHint("<nickt>")).toContain("<nickt>");
  });
});
