import { describe, expect, it } from "vitest";

import { PARAGRAPH_BREAK, SHAPE } from "./shape";

describe("how fish.audio is sent a line", () => {
  it("marks each paragraph break once, and flattens every other run of whitespace", () => {
    expect(SHAPE.fish("esa es ella.\n\nEstá en   nuestra casa.  \r\n \n Ven.", undefined)).toBe(
      ["esa es ella.", "Está en nuestra casa.", "Ven."].join(PARAGRAPH_BREAK),
    );
  });

  it("drops breaks at either end", () => {
    expect(SHAPE.fish("\n\n Hello there. \n", undefined)).toBe("Hello there.");
  });

  it("opens every paragraph with the accent, since each is spoken on its own", () => {
    expect(SHAPE.fish("Aye.\n\n<hic> <He points north.>\nGo.", "[Scottish accent]")).toBe(
      [
        "[Scottish accent] Aye.",
        "[Scottish accent] [hic] <He points north.>",
        "[Scottish accent] Go.",
      ].join(PARAGRAPH_BREAK),
    );
  });
});

describe("a voice marker on fish.audio", () => {
  it.each(["goblin-male-zany", "dryad"])("carries the %s slot's accent into the paragraphs after it", (slot) => {
    const tags = { dwarf: "[Scottish accent]", [slot]: "[nasal]" };
    expect(SHAPE.fish(`Aye.\n\n_${slot}_\nOne.\n\nTwo.`, tags.dwarf, { raceTags: tags })).toBe(
      ["[Scottish accent] Aye.", `_${slot}_`, "[nasal] One.", "[nasal] Two."].join(
        PARAGRAPH_BREAK,
      ),
    );
  });
});

describe("how fish.audio's S3 models are sent a line", () => {
  it("keeps a blank line and a line break apart, and flattens every other run of whitespace", () => {
    expect(SHAPE["fish-s3"]("Dear Sara,\nI write.\n\n  Go   now. \r\n \n ", undefined)).toBe(
      "Dear Sara,\nI write.\n\nGo now.",
    );
  });

  it("gives the directions once, before the speech, rather than per paragraph or sentence", () => {
    expect(SHAPE["fish-s3"]("Aye. Go.\n\nNow.", "[slow, flat]", { npc: "[weak]" })).toBe(
      "[slow, flat] [weak] Aye. Go.\n\nNow.",
    );
  });

  it("gives a manner the NPC acts out to the NPC as a cue, and a scene still to the narrator", () => {
    expect(SHAPE["fish-s3"]("보냈다고요?\n\n<중얼거리며>... 그 친군. <딸꾹> <생각에 잠기는 엘로>", undefined)).toBe(
      "보냈다고요?\n\n[중얼거리며]... 그 친군. [딸꾹] <생각에 잠기는 엘로>",
    );
  });

  it("leaves the S2 shaping as it was", () => {
    expect(SHAPE.fish("<중얼거리며> 그 친군.", undefined)).toBe("<중얼거리며> 그 친군.");
  });
});

describe("how ElevenLabs is sent a line", () => {
  it("keeps its paragraph breaks as written, so its takes do not all turn stale", () => {
    expect(SHAPE.elevenlabs("One.\n\nTwo.", undefined)).toBe("One.\n\nTwo.");
  });
});

describe("a span in a script with no lowercase letter, on either provider", () => {
  // It must survive shaping as a direction, so segments() can hand it to the narrator.
  it("is left whole for the narrator", () => {
    const line = "唉。<他打开纸条。>好了。";
    expect(SHAPE.elevenlabs(line, undefined)).toBe(line);
    expect(SHAPE.fish(line, undefined)).toBe(line);
  });
});

describe("how VoiceStudio is sent a line", () => {
  it("keeps text plain because directions use the instructions field", () => {
    expect(SHAPE.voicestudio("Hello.\n\nGoodbye.", "[Scottish accent]")).toBe("Hello.\nGoodbye.");
    expect(SHAPE.voicestudio("[sighs] Hello. [short pause] Goodbye.", undefined)).toBe("Hello. Goodbye.");
  });

  // It would read the sound's name aloud: "sigh, I suppose so".
  it("drops the NPC's sounds", () => {
    expect(SHAPE.voicestudio("<sigh> I suppose <hic> so.", undefined)).toBe("I suppose so.");
  });
});
