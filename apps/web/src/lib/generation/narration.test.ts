import { describe, expect, it } from "vitest";

import {
  accentTagged,
  bareDirection,
  directionFor,
  audioTags,
  hasNarration,
  narratorOnly,
  npcDirection,
  restoresOnlyNarration,
  segments,
  slotsOf,
  voiceAfter,
  markerCanStartAt,
  voiceMarkers,
} from "./narration";

describe("audioTags", () => {
  it("turns a lowercase sound into the tag syntax ElevenLabs performs", () => {
    expect(audioTags("Take some coin... <hic>... some new armor")).toBe(
      "Take some coin... [hic]... some new armor",
    );
  });

  it("converts every sound in a line", () => {
    expect(audioTags("Ye're brave... <cough>... fer me. <cough>")).toBe(
      "Ye're brave... [cough]... fer me. [cough]",
    );
  });

  it("leaves a capitalised direction alone, because the narrator reads it", () => {
    expect(audioTags("Hm. <cough> <He turns away.>")).toBe("Hm. [cough] <He turns away.>");
  });

  it("leaves an unbalanced bracket alone rather than guessing", () => {
    expect(audioTags("What < is this")).toBe("What < is this");
  });

  it("takes a lowercase letter in any script for a sound", () => {
    expect(audioTags("<hic>")).toBe("[hic]");
    // viVN: a lowercase accented first letter is still a lowercase letter.
    expect(audioTags("<thì thầm>")).toBe("[thì thầm]");
  });

  it("takes a short word in a script with no case for a sound too", () => {
    // Every caseless sound in the corpus is three characters or fewer, and its shortest
    // caseless direction is six.
    expect(audioTags("<嗝>")).toBe("[嗝]");
    expect(audioTags("呃。<咳嗽>")).toBe("呃。[咳嗽]");
    expect(audioTags("<猪哼声>")).toBe("[猪哼声]");
    expect(audioTags("<콜록>")).toBe("[콜록]");
    // Past that line: a direction, and it stays bracketed for the narrator.
    expect(audioTags("<他打开纸条。>")).toBe("<他打开纸条。>");
  });
});

describe("segments", () => {
  it("splits speech from a trailing direction", () => {
    expect(segments("Excellent.\n\n<He opens the note.>")).toEqual([
      { speaker: "npc", text: "Excellent." },
      { speaker: "narrator", text: "He opens the note." },
    ]);
  });

  it("hands a bracketed span to the narrator wherever case cannot decide", () => {
    // zhCN and zhTW: no lowercase letter exists, so no span can be a sound.
    expect(segments(audioTags("唉。<他打开纸条。>好了。"))).toEqual([
      { speaker: "npc", text: "唉。" },
      { speaker: "narrator", text: "他打开纸条。" },
      { speaker: "npc", text: "好了。" },
    ]);
    expect(segments(audioTags("<薩爾低吼着。>"))).toEqual([
      { speaker: "narrator", text: "薩爾低吼着。" },
    ]);
    // ruRU and viVN: case exists, just not in ASCII, so an accented capital is not lowercase.
    expect(segments(audioTags("<Он разворачивает записку.>"))).toEqual([
      { speaker: "narrator", text: "Он разворачивает записку." },
    ]);
    expect(segments(audioTags("<Ánh mắt nàng…>"))).toEqual([
      { speaker: "narrator", text: "Ánh mắt nàng…" },
    ]);
  });

  it("keeps reading order when a direction comes first", () => {
    expect(segments("<Sirra begins translating.>\n\nThere we are.")).toEqual([
      { speaker: "narrator", text: "Sirra begins translating." },
      { speaker: "npc", text: "There we are." },
    ]);
  });

  it("handles a line that is nothing but a direction", () => {
    expect(segments("<Sirra begins translating the note...>")).toEqual([
      { speaker: "narrator", text: "Sirra begins translating the note..." },
    ]);
  });

  it("alternates through more than one direction", () => {
    const parts = segments("One. <A pause.> Two. <A longer pause.>");
    expect(parts.map((p) => p.speaker)).toEqual(["npc", "narrator", "npc", "narrator"]);
  });

  it("returns one npc segment when there is no direction", () => {
    expect(segments("Just talking.")).toEqual([{ speaker: "npc", text: "Just talking." }]);
  });

  it("leaves an unbalanced bracket in the spoken text rather than guessing", () => {
    // The gate refuses this line anyway; inventing a closing bracket here would hide that.
    expect(segments("What < is this")).toEqual([{ speaker: "npc", text: "What < is this" }]);
  });

  it("makes no narrator turn out of <>", () => {
    expect(segments("A <> B")).toEqual([{ speaker: "npc", text: "A <> B" }]);
  });

  it("leaves a lowercase sound with the npc", () => {
    // <hic> is the dwarf hiccuping, not the game narrating. Handing it to a narrator would have
    // a second voice say "hic". audioTags has usually turned it into [hic] before this runs;
    // either way it stays in the NPC's own turn.
    expect(segments("Take some coin... <hic>... some new armor")).toEqual([
      { speaker: "npc", text: "Take some coin... <hic>... some new armor" },
    ]);
  });

  it("splits on the capital, not on the bracket", () => {
    // Capitalisation is the whole rule: a direction names someone, a sound does not.
    expect(segments("Hm. <cough> <He turns away.>")).toEqual([
      { speaker: "npc", text: "Hm. <cough>" },
      { speaker: "narrator", text: "He turns away." },
    ]);
  });

  it("keeps a direction with no full stop, which the corpus has", () => {
    // "Motega shrugs his shoulder" is why the rule is capitalisation and not punctuation.
    expect(segments("<Motega shrugs his shoulder>")).toEqual([
      { speaker: "narrator", text: "Motega shrugs his shoulder" },
    ]);
  });

  it("drops whitespace-only pieces", () => {
    expect(segments("  <A pause.>  ")).toEqual([{ speaker: "narrator", text: "A pause." }]);
  });
});

describe("hasNarration", () => {
  it("is true only for a capitalised, well-formed direction", () => {
    expect(hasNarration("Hello <He waves.> there")).toBe(true);
    expect(hasNarration("Hello there")).toBe(false);
    expect(hasNarration("What < is this")).toBe(false);
    expect(hasNarration("Ye're brave... <cough>...")).toBe(false);
  });
});

describe("narratorOnly", () => {
  it("is true for a narrator line with no stretch handed to another voice", () => {
    expect(narratorOnly("narrator-male", "A worn note lies here.")).toBe(true);
    expect(narratorOnly("narrator-male", "<The box hums.> It is warm.")).toBe(true);
    expect(narratorOnly("narrator-male", "_narrator-male_ It is warm.")).toBe(true);
  });

  it("is false for an NPC's line, stage directions or not", () => {
    expect(narratorOnly("dwarf-male-gruff", "Aye, lad.")).toBe(false);
    expect(narratorOnly("dwarf-male-gruff", "<He spits.> Aye, lad.")).toBe(false);
  });

  it("is true for an NPC's line that is nothing but a stage direction", () => {
    expect(narratorOnly("dwarf-male-gruff", "<The box hums softly.>")).toBe(true);
  });

  it("is false for a narrator line a marker hands to an NPC's voice", () => {
    expect(narratorOnly("narrator-male", "The box crackles. _goblin-male-zany_ Hello, friend!")).toBe(false);
  });
});

describe("slotsOf", () => {
  it("is the NPC's own slot for an ordinary line", () => {
    expect(slotsOf("Aye, lad.", "dwarf-male-gruff")).toEqual(["dwarf-male-gruff"]);
  });

  it("adds the narrator for a stage direction", () => {
    expect(slotsOf("<He spits.> Aye, lad.", "dwarf-male-gruff")).toEqual(["narrator-male", "dwarf-male-gruff"]);
  });

  it("leaves out the NPC's own slot when the narrator reads every word", () => {
    expect(slotsOf("<The box hums softly.>", "dwarf-male-gruff")).toEqual(["narrator-male"]);
  });

  it("leaves out the NPC's own slot when a marker hands it the whole line", () => {
    expect(slotsOf("_orc-male-shady_ Psst.", "dwarf-male-gruff")).toEqual(["orc-male-shady"]);
  });
});

describe("restoresOnlyNarration", () => {
  const corpus = "A crystal fragment.";

  it("is true when only a direction was put back", () => {
    expect(restoresOnlyNarration("<He turns it over.>\n\nA crystal fragment.", corpus)).toBe(true);
  });

  it("is false when a word changed as well", () => {
    expect(restoresOnlyNarration("<He turns it over.>\n\nA crystal shard.", corpus)).toBe(false);
  });

  it("is false for an ordinary rewrite with no direction at all", () => {
    // The rewrites worth reviewing: a $ token turned into words, "adventurerama", the line
    // that is the single letter "x".
    expect(restoresOnlyNarration("Plenty of leather.", corpus)).toBe(false);
  });

  it("ignores whitespace, which the strip leaves behind unevenly", () => {
    expect(restoresOnlyNarration("<He turns it over.>   A crystal   fragment.", corpus)).toBe(true);
  });
});

describe("accentTagged", () => {
  it("prefixes the tag to a plain line", () => {
    expect(accentTagged("Welcome to Ironforge.", "[Scottish accent]")).toBe(
      "[Scottish accent] Welcome to Ironforge.",
    );
  });

  it("sends the race's tag once per stretch, not per sentence", () => {
    expect(accentTagged("Aye. Off with ye.", "[Scottish accent]")).toBe("[Scottish accent] Aye. Off with ye.");
  });

  it("repeats an NPC's direction before every sentence, which eleven_v4 otherwise forgets", () => {
    expect(accentTagged("Ahoy. Ye'll do!\n\nWhat say \"ye?\" Go.", "[Scottish accent]", { npc: "[pirate accent]" })).toBe(
      "[Scottish accent] [pirate accent] Ahoy. [pirate accent] Ye'll do!\n\n[pirate accent] What say \"ye?\" [pirate accent] Go.",
    );
    expect(accentTagged("Ahoy. Go.", undefined, { npc: "[pirate accent]" })).toBe(
      "[pirate accent] Ahoy. [pirate accent] Go.",
    );
  });

  it("does not end a sentence at an ellipsis, spaced or not", () => {
    expect(accentTagged("Adventurer... yeah. Aye.", undefined, { npc: "[pirate]" })).toBe(
      "[pirate] Adventurer... yeah. [pirate] Aye.",
    );
    expect(accentTagged("Well. . . maybe. Aye.", undefined, { npc: "[pirate]" })).toBe(
      "[pirate] Well. . . maybe. [pirate] Aye.",
    );
  });

  it("does not end a sentence after a title", () => {
    expect(accentTagged("Ask Mr. Flint and Mrs. Dalson. Go.", undefined, { npc: "[pirate]" })).toBe(
      "[pirate] Ask Mr. Flint and Mrs. Dalson. [pirate] Go.",
    );
  });

  it("does not split a direction at its own full stop", () => {
    expect(accentTagged("Hello. Bye.", undefined, { npc: "[quiet. Slow]" })).toBe(
      "[quiet. Slow] Hello. [quiet. Slow] Bye.",
    );
  });

  it("leaves an NPC's direction off a stretch a marker hands to another slot", () => {
    expect(accentTagged("Aye. _goblin-male-zany_ Wizbang. Here!", undefined, { npc: "[pirate]" })).toBe(
      "[pirate] Aye. _goblin-male-zany_ Wizbang. Here!",
    );
  });

  it("leaves the line alone when the race has no tag", () => {
    expect(accentTagged("Welcome to Ironforge.", undefined)).toBe("Welcome to Ironforge.");
  });

  it("tags the speech but not the direction the narrator reads", () => {
    expect(accentTagged("Excellent.\n\n<He opens the note.>", "[Scottish accent]")).toBe(
      "[Scottish accent] Excellent.\n\n<He opens the note.>",
    );
  });

  it("tags every stretch of speech a direction interrupts", () => {
    expect(accentTagged("Aye. <He nods.> Off with ye.", "[Scottish accent]")).toBe(
      "[Scottish accent] Aye. <He nods.> [Scottish accent] Off with ye.",
    );
  });

  it("keeps a sound already rewritten by audioTags with the speech that makes it", () => {
    expect(accentTagged("Take some coin... [hic]", "[Scottish accent]")).toBe(
      "[Scottish accent] Take some coin... [hic]",
    );
  });

  it("leaves an unbalanced bracket as damage for the gate to refuse", () => {
    expect(accentTagged("What < is this", "[Scottish accent]")).toBe(
      "[Scottish accent] What < is this",
    );
  });
});

describe("voice markers", () => {
  const wizbang = [
    "A tiny voice crackles from deep within the machine.",
    "",
    "_goblin-male-zany_",
    '"Wizbang here! <Static fills the line.> *Hic*... What? No, I\'m fine!"',
  ].join("\n");

  it("hands the rest of the line to the marked slot, directions still to the narrator", () => {
    expect(segments(wizbang)).toEqual([
      { speaker: "npc", text: "A tiny voice crackles from deep within the machine." },
      { speaker: "npc", voice: "goblin-male-zany", text: '"Wizbang here!' },
      { speaker: "narrator", text: "Static fills the line." },
      { speaker: "npc", voice: "goblin-male-zany", text: '*Hic*... What? No, I\'m fine!"' },
    ]);
  });

  it("switches again at the next marker", () => {
    expect(segments("_gnome-female-1_ One. _narrator-male_ Two.")).toEqual([
      { speaker: "npc", voice: "gnome-female-1", text: "One." },
      { speaker: "npc", voice: "narrator-male", text: "Two." },
    ]);
  });

  it("switches from a hyphenated slot to slots with one word", () => {
    expect(segments("_narrator-male_ The forest stirs. _dryad_ Welcome. _ancient_ Stay awhile.")).toEqual([
      { speaker: "npc", voice: "narrator-male", text: "The forest stirs." },
      { speaker: "npc", voice: "dryad", text: "Welcome." },
      { speaker: "npc", voice: "ancient", text: "Stay awhile." },
    ]);
  });

  it("accepts a slot that starts with a digit", () => {
    expect(segments("_7th-guard_ Halt!")).toEqual([{ speaker: "npc", voice: "7th-guard", text: "Halt!" }]);
  });

  it("can start after a space, but not in a word or a stage direction", () => {
    const text = "Hm. <She waves. > snake";
    expect([0, 4, 16, 18, 20].filter((start) => markerCanStartAt(text, start))).toEqual([0, 4, 18]);
  });

  it("are found where they stand, but not inside a stage direction", () => {
    const text = "Hm.\n\n_dryad_ Hello. <A note says _ancient_ on it.> _7th-guard_ Halt!";
    const found = voiceMarkers(text);
    expect(found.map(({ voice }) => voice)).toEqual(["dryad", "7th-guard"]);
    expect(found.map(({ start, end }) => text.slice(start, end))).toEqual(["_dryad_", "_7th-guard_"]);
  });

  it("leaves underscores inside words and malformed slot names as text", () => {
    expect(segments("snake_case-thing_ and prefix_dryad_suffix and _bad--slot_ stay words.")).toEqual([
      { speaker: "npc", text: "snake_case-thing_ and prefix_dryad_suffix and _bad--slot_ stay words." },
    ]);
  });

  it("is not narration", () => {
    expect(hasNarration("_goblin-male-zany_ Hello.")).toBe(false);
  });

  it("gives a marked stretch its own race's accent", () => {
    const tags = { dwarf: "[Scottish accent]", goblin: "[fast, nasal]" };
    expect(accentTagged("Aye. _goblin-male-zany_ Wizbang here!", tags.dwarf, { raceTags: tags })).toBe(
      "[Scottish accent] Aye. _goblin-male-zany_ [fast, nasal] Wizbang here!",
    );
  });

  it("gives a marked stretch its own flavor's direction after its race's", () => {
    const tags = { goblin: "[fast, nasal]", "goblin-male-zany": "[manic]" };
    expect(accentTagged("Hm. _goblin-male-zany_ Wizbang here!", undefined, { raceTags: tags })).toBe(
      "Hm. _goblin-male-zany_ [fast, nasal] [manic] Wizbang here!",
    );
  });

  it("leaves a stretch untagged when the marked race has no direction", () => {
    expect(accentTagged("Aye. _narrator-male_ He left.", "[Scottish accent]", { raceTags: {} })).toBe(
      "[Scottish accent] Aye. _narrator-male_ He left.",
    );
  });

  it("reports who is speaking at the end, for the next paragraph", () => {
    expect(voiceAfter("Hi. _goblin-male-zany_ Yo.")).toBe("goblin-male-zany");
    expect(voiceAfter("Still going.", "goblin-male-zany")).toBe("goblin-male-zany");
    expect(voiceAfter("Plain.")).toBeUndefined();
  });
});

describe("directionFor", () => {
  const tags = { dwarf: "[Scottish accent]", "dwarf-female-young": "[girlish]", "gnome-male-young": "[boyish]" };

  it("is the race's direction for a flavor with none of its own", () => {
    expect(directionFor("dwarf-male-grim", tags)).toBe("[Scottish accent]");
  });

  it("adds a flavor's direction after its race's", () => {
    expect(directionFor("dwarf-female-young", tags)).toBe("[Scottish accent] [girlish]");
  });

  it("is a flavor's own direction when its race has none", () => {
    expect(directionFor("gnome-male-young", tags)).toBe("[boyish]");
    expect(directionFor("gnome-male-zany", tags)).toBeUndefined();
  });

  it("does not read a race's direction twice for a slot named by the race alone", () => {
    expect(directionFor("dwarf", tags)).toBe("[Scottish accent]");
  });
});

describe("npcDirection", () => {
  const directions = new Map([["creature:1", "[pirate accent]"], ["creature:2", "[pirate accent]"], ["creature:3", "[lisp]"]]);
  const npc = (npcId: number) => ({ npcType: "creature" as const, npcId });

  it("is the NPC's direction for a file only it speaks", () => {
    expect(npcDirection([npc(1)], directions)).toBe("[pirate accent]");
    expect(npcDirection([npc(4)], directions)).toBeUndefined();
  });

  it("holds for a shared file only when every NPC on it has the same one", () => {
    expect(npcDirection([npc(1), npc(2)], directions)).toBe("[pirate accent]");
    expect(npcDirection([npc(1), npc(4)], directions)).toBeUndefined();
    expect(npcDirection([npc(1), npc(3)], directions)).toBeUndefined();
  });

  it("keys by kind as well as id", () => {
    expect(npcDirection([{ npcType: "gameobject" as const, npcId: 1 }], directions)).toBeUndefined();
  });
});

describe("bareDirection", () => {
  it("drops the brackets around a stored direction", () => {
    expect(bareDirection("[Scottish accent]")).toBe("Scottish accent");
    expect(bareDirection(" [ boyish ] ")).toBe("boyish");
  });

  it("leaves a bare direction, and one that is not a single span, as they are", () => {
    expect(bareDirection("Scottish accent")).toBe("Scottish accent");
    expect(bareDirection("[fast] [nasal]")).toBe("[fast] [nasal]");
  });
});
