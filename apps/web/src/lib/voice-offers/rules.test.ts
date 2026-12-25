import { describe, expect, it } from "vitest";

import { matchOffers, MAX_OFFER_BYTES, offerLink } from "./rules";

describe("a share link", () => {
  it("is taken from ElevenLabs over https", () => {
    const link = "https://elevenlabs.io/app/voice-lab/share/abc/def";
    expect(offerLink(` ${link} `)).toBe(link);
    expect(offerLink("https://www.elevenlabs.io/x")).toBe("https://www.elevenlabs.io/x");
  });

  it.each([
    "abc123",
    "http://elevenlabs.io/x",
    "javascript:alert(1)",
    "https://elevenlabs.io.evil.example/x",
    "https://evilelevenlabs.io/x",
    "https://elevenlabs.io@evil.example/x",
    "https://me:pw@elevenlabs.io/x",
    `https://elevenlabs.io/${"x".repeat(600)}`,
  ])("refuses %s", (link) => expect(offerLink(link)).toBeNull());
});

describe("a zip's files", () => {
  const file = (path: string, size = 100) => ({ path, size });
  const voices = ["orc-male-shady", "human-female", "narrator"];

  it("go to the voice they are named for, whatever the folder or the case", () => {
    const { matched, refused } = matchOffers([file("My voices/Orc-Male-Shady.MP3"), file("narrator.mp3")], voices);
    expect(matched.map((m) => [m.slot, m.file.path])).toEqual([
      ["narrator", "narrator.mp3"],
      ["orc-male-shady", "My voices/Orc-Male-Shady.MP3"],
    ]);
    expect(refused).toEqual([]);
  });

  it("are refused one by one, each with its reason", () => {
    const { matched, refused } = matchOffers(
      [
        file("a/narrator.mp3"),
        file("b/narrator.mp3"),
        file("orc-mail.mp3"),
        file("human-female.wav"),
        file("orc-male-shady.mp3", MAX_OFFER_BYTES + 1),
      ],
      voices,
    );
    expect(matched).toEqual([]);
    expect(Object.fromEntries(refused.map((r) => [r.path, r.reason]))).toEqual({
      "a/narrator.mp3": "duplicate",
      "b/narrator.mp3": "duplicate",
      "orc-mail.mp3": "unmatched",
      "human-female.wav": "format",
      "orc-male-shady.mp3": "size",
    });
  });

  it("leave out what a Mac adds to a zip", () => {
    const { matched, refused } = matchOffers([file("narrator.mp3"), file("__MACOSX/._narrator.mp3"), file(".DS_Store")], voices);
    expect(matched).toHaveLength(1);
    expect(refused).toEqual([]);
  });
});
