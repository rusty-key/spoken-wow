import { describe, expect, it } from "vitest";

import type { Lang } from "@/lib/lang";
import { applyFishLexicon, fishRules, fishUse } from "./fish-lexicon";
import type { LexiconEntry } from "./lexicon";

const ENTRIES: LexiconEntry[] = [
  { grapheme: "Thrall", ipa: "θɹɔl", confidence: "high" },
  { grapheme: "Caer", ipa: "kɑɹ", confidence: "high" },
  { grapheme: "Hakkar", ipa: "ˈhækɑɹ", confidence: "high" },
  { grapheme: "Atal'Hakkar", ipa: "ɑtəlˈhækɑɹ", confidence: "high" },
  { grapheme: "Thuzad", alias: "thoozad", confidence: "check" },
  { grapheme: "Gnomeregan", alias: "nomeregan", confidence: "high" },
  { grapheme: "Loch", ipa: "lɔx", confidence: "check" },
];

const phoneme = (arpabet: string) => `<|phoneme_start|>${arpabet}<|phoneme_end|>`;

describe("English", () => {
  const rules = fishRules(ENTRIES, "enUS");
  const apply = (text: string) => applyFishLexicon(text, rules);

  it("speaks IPA as an ARPAbet phoneme tag, and a respelling as written", () => {
    expect(apply("Thrall waits in Gnomeregan.")).toBe(
      `${phoneme("TH R AO1 L")} waits in nomeregan.`,
    );
  });

  it("matches whole words only", () => {
    expect(apply("Caer Darrow, not Caern.")).toBe(`${phoneme("K AA1 R")} Darrow, not Caern.`);
  });

  it("treats an apostrophe as part of a name, except in a possessive", () => {
    expect(apply("Kel'Thuzad")).toBe("Kel'Thuzad");
    expect(apply("Thrall's axe")).toBe(`${phoneme("TH R AO1 L")}'s axe`);
  });

  it("prefers the longest name, and never rewrites a replacement", () => {
    expect(apply("Atal'Hakkar and Hakkar")).toBe(
      `${phoneme("AA0 T AH0 L HH AE1 K AA0 R")} and ${phoneme("HH AE1 K AA0 R")}`,
    );
  });

  it("ignores case, as the lexicon's rules do", () => {
    expect(apply("THRALL!")).toBe(`${phoneme("TH R AO1 L")}!`);
  });

  it("skips an entry whose IPA will not convert", () => {
    expect(apply("Loch Modan")).toBe("Loch Modan");
    expect(fishUse(ENTRIES[6], "enUS")).toBe("unused");
  });
});

describe("another language", () => {
  const rules = fishRules(ENTRIES, "deDE");

  it("uses respellings only: fish.audio has no phoneme format for it", () => {
    expect(applyFishLexicon("Thrall grüßt Gnomeregan.", rules)).toBe("Thrall grüßt nomeregan.");
    expect(fishUse(ENTRIES[0], "deDE")).toBe("unused");
    expect(fishUse(ENTRIES[5], "deDE")).toBe("respelling");
  });
});

describe("CJK names without spaces", () => {
  const entries: LexiconEntry[] = [
    { grapheme: "角鷹獸", alias: "jiao-ying-shou", confidence: "high" },
    { grapheme: "角鹰兽", alias: "jiao-ying-shou", confidence: "high" },
    { grapheme: "Thrall", alias: "thrawl", confidence: "high" },
    { grapheme: "Caer", alias: "kair", confidence: "high" },
    { grapheme: "鷹獸", alias: "B", confidence: "high" },
    { grapheme: "角鷹", alias: "C", confidence: "high" },
    { grapheme: "アゼロス", alias: "azeroth", confidence: "high" },
    { grapheme: "아제로스", alias: "azero", confidence: "high" },
  ];
  const apply = (text: string, lang: Lang = "zhTW") =>
    applyFishLexicon(text, fishRules(entries, lang));

  it("matches Traditional Chinese inside continuous Han text", () => {
    expect(apply("一隻角鷹獸。")).toBe("一隻jiao-ying-shou。");
    expect(apply("角鷹獸的蛋")).toBe("jiao-ying-shou的蛋");
    expect(apply("這是一隻角鷹獸")).toBe("這是一隻jiao-ying-shou");
  });

  it("matches Simplified Chinese inside continuous Han text", () => {
    expect(apply("一只角鹰兽。", "zhCN")).toBe("一只jiao-ying-shou。");
    expect(apply("角鹰兽的蛋", "zhCN")).toBe("jiao-ying-shou的蛋");
    expect(apply("这是一只角鹰兽", "zhCN")).toBe("这是一只jiao-ying-shou");
  });

  it("matches beside Chinese punctuation, spaces, digits and mixed Latin", () => {
    expect(apply("「角鷹獸」，快走。")).toBe("「jiao-ying-shou」，快走。");
    expect(apply("角鷹獸 快走")).toBe("jiao-ying-shou 快走");
    expect(apply("一隻 角鷹獸 的蛋")).toBe("一隻 jiao-ying-shou 的蛋");
    expect(apply("123角鷹獸456")).toBe("123jiao-ying-shou456");
    expect(apply("Thrall馴服了角鷹獸。")).toBe("thrawl馴服了jiao-ying-shou。");
    expect(apply("角鷹獸Thrall")).toBe("jiao-ying-shouthrawl");
  });

  it("keeps Latin word boundaries in English and mixed text", () => {
    expect(apply("Caer Darrow, not Caern.")).toBe("kair Darrow, not Caern.");
    expect(apply("Thrall Thralling xThrall Thrall2")).toBe("thrawl Thralling xThrall Thrall2");
    expect(apply("Caer是角鷹獸")).toBe("kair是jiao-ying-shou");
  });

  it("replaces adjacent names once and prefers the longest", () => {
    expect(apply("角鷹獸鷹獸角鷹")).toBe("jiao-ying-shouBC");
    expect(apply("角鷹獸角鷹獸")).toBe("jiao-ying-shoujiao-ying-shou");
  });

  it("matches Japanese and Korean names without language-specific rules", () => {
    expect(apply("ここはアゼロスです", "jaJP")).toBe("ここはazerothです");
    expect(apply("아제로스는", "koKR")).toBe("azero는");
  });
});
