import { describe, expect, it } from "vitest";

import { checkLine } from "./checks";
import type { Envelope } from "./envelope";
import { judgeReaderWords } from "./reader-copies";
import { submissionFrom } from "./submission";

type Reader = { race: string; class: string; classID?: string; name?: string };

const ORC_WARRIOR: Reader = { race: "오크", class: "전사", classID: "1" };
const UNDEAD_MAGE: Reader = { race: "언데드", class: "마법사", classID: "8" };
const UNDEAD_ROGUE: Reader = { race: "언데드", class: "도적", classID: "4" };
const TROLL_HUNTER: Reader = { race: "트롤", class: "사냥꾼", classID: "3" };
const TAUREN_DRUID: Reader = { race: "타우렌", class: "드루이드", classID: "11" };
const DWARF_WARRIOR: Reader = { race: "드워프", class: "전사", classID: "1" };
const HUMAN_HUNTER: Reader = { race: "인간", class: "사냥꾼", classID: "3" };
const HUMAN_MAGE: Reader = { race: "인간", class: "마법사", classID: "8" };

let nextId = 1;

/** A row as intake stores it, from the text one reader's client showed. */
function row(text: string, reader: Reader, where: Record<string, string>, locale = "koKR") {
  const envelope: Envelope = {
    source: "quests",
    fields: {
      ...where,
      npc: "1 X",
      locale,
      build: "1.12.1/5875",
      shown: "1",
      readerRace: reader.race,
      readerClass: reader.class,
      ...(reader.name ? { reader: reader.name } : {}),
      ...(reader.classID ? { readerClassID: reader.classID } : {}),
    },
    text,
  };
  const submission = submissionFrom(envelope)!;
  return { id: nextId++, raw: submission.raw, text: submission.text };
}

const quest = (id: number, event: string) => ({ quest: String(id), event });

// 375 "The Chill of Death" accept (every Horde race), the sentence holding the word. The army is
// the Forsaken's whoever reads it.
const CHILL = (_: Reader) => "저는 부름에 따라 실바나스님의 강력한 언데드 군대를 위해 시체 운반 가방을 수선해 왔어요.";
const CHILL_ENGLISH = "When the call arose I sewed body bags for the fallen soldiers of Sylvanas's mighty army.";

// 1063 "The Elder Crone" accept (every Horde race): four times the tauren, each a fixed phrase.
const CRONE_KO =
  "돌발톱 산맥의 정령들을 수호하려면 우리의 동맹인 타우렌에게 조언을 구해야 해요. 원로들이라면 지혜를 나눠줄 거예요.\n\n" +
  "타우렌 족장들을 많이 알지는 못하지만 나이 많고 지혜로운 마가타라는 족장은 알고 있답니다. 그녀에게서 타우렌 종족의 지혜를 얻을 수 있을 거예요.\n\n" +
  "마가타는 타우렌의 수도 썬더 블러프의 북동쪽 절벽에 있는 장로의 봉우리에 살고 있어요.";
const CRONE_EN =
  "To truly tend the spirits of Stonetalon we must consult the tauren elders.  I do not know many of their leaders' names, " +
  "but I do know of one: Magatha.  I have heard that she is very old, and she knows much.  If anyone can marshal spiritual " +
  "aid from the tauren, it is she.";

// 2279 "The Platinum Discs" complete (every Alliance race): the class is the reader's ($C|1이여;여;,
// which the client prints with the particle the class takes), the dwarves are the line's.
const DISCS = (reader: Reader, particle: string) =>
  `대단한 ${reader.class}${particle}, 자네는 올해의 고고학적 발견에 해당하는 유물을 찾은 걸세! 아니. 그걸로는 부족하지. 세기의 발견이야! ` +
  "바로 드워프의 마법적 창조에 대한 정당성을 확증할 수도 있단 말이지!";
const DISCS_ENGLISH =
  "My fine $c, you may have just made the archaeological find of the year!  By the Gods who am I kidding, the find of the century!  " +
  "This may well prove outright once and for all the legitimacy of the Dwarves' enchanted creation!";

// 4105 "Salve via Gathering" complete (every Alliance race): "$r을" is the reader's race.
const SALVE = (reader: Reader) =>
  `수고하셨습니다 Tester - 우리가 이것을 정화하면 악령의 숲을 되찾는 데 도움이 될 것입니다. 부패로부터 땅을 되찾는 일은 ${reader.race}을 기다리지 않습니다!`;

describe("judgeReaderWords", () => {
  it("keeps a race word another race saw too: 375's undead army", () => {
    const undead = row(CHILL(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(CHILL(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    expect(undead.text).toContain("강력한 $R 군대");
    expect(orc.text).toContain("강력한 언데드 군대");

    const judged = judgeReaderWords(undead, [orc]);
    expect(judged?.text).toBe(orc.text);
    expect(judged?.change).toEqual({ removed: "$R", added: "언데드" });
    expect(judged?.findings).toEqual([
      { tone: "fix", message: '"언데드" is part of the line, not the player\'s race: 오크 saw the same word here.' },
    ]);
  });

  it("pairs copies from players of different names", () => {
    const line = (reader: Reader) => `${reader.name}님, ${CHILL(reader)}`;
    const sylv = { ...UNDEAD_MAGE, name: "Sylv" };
    const thrall = { ...ORC_WARRIOR, name: "Thrall" };
    const undead = row(line(sylv), sylv, quest(375, "accept"));
    const orc = row(line(thrall), thrall, quest(375, "accept"));
    expect(undead.raw).not.toContain("Sylv");

    expect(judgeReaderWords(undead, [orc])?.text).toBe(`$N님, ${CHILL(thrall)}`);
  });

  it("offers the kept word as the fix on the review page", () => {
    const undead = row(CHILL(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(CHILL(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    const check = checkLine({
      text: undead.text,
      english: CHILL_ENGLISH,
      locale: "koKR",
      readers: judgeReaderWords(undead, [orc]),
    });
    expect(check.verdict).toBe("fix");
    expect(check.fix).toEqual({ removed: "$R", added: "언데드", text: orc.text });
  });

  it("offers the kept word as the fix where no English line was found", () => {
    const undead = row(CHILL(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(CHILL(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    const check = checkLine({ text: undead.text, english: null, locale: "koKR", readers: judgeReaderWords(undead, [orc]) });
    expect(check.fix).toEqual({ removed: "$R", added: "언데드", text: orc.text });
    expect(check.findings.at(-1)).toEqual({ tone: "info", message: "No English line was found to compare it with." });
  });

  it("starts an edit from the kept word where the page would mark another of its token", () => {
    // The first 언데드 is the reader's race; the army's is the line's own.
    const line = (reader: Reader) => `${reader.race}여, ${CHILL(reader)}`;
    const undead = row(line(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(line(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    expect(undead.text).toMatch(/^\$R여, .*강력한 \$R 군대/);

    const judged = judgeReaderWords(undead, [orc]);
    expect(judged?.text).toBe(`$R여, ${CHILL(UNDEAD_MAGE)}`);
    const check = checkLine({ text: undead.text, english: null, locale: "koKR", readers: judged });
    expect(check.fix).toBeUndefined();
    expect(check.draft).toBe(judged?.text);
    expect(check.findings.at(-1)).toEqual({ tone: "info", message: "No English line was found to compare it with." });
  });

  it("starts an edit from the kept word where another finding leaves no one-click fix", () => {
    const undead = row(CHILL(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(CHILL(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    // The full English line asks for the name, which the Korean leaves out.
    const check = checkLine({
      text: undead.text,
      english: `${CHILL_ENGLISH}  Help me, $N, so that I can continue to serve the cause.`,
      locale: "koKR",
      readers: judgeReaderWords(undead, [orc]),
    });
    expect(check.verdict).toBe("fix");
    expect(check.fix).toBeUndefined();
    expect(check.draft).toBe(orc.text);
  });

  it("starts the edit with the line's own fix made too", () => {
    const line = (reader: Reader) => `${reader.class}, ${CHILL(reader)}`;
    const undead = row(line(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(line(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    const check = checkLine({
      text: undead.text,
      english: `$N, ${CHILL_ENGLISH}`,
      locale: "koKR",
      readers: judgeReaderWords(undead, [orc]),
    });
    expect(check.fix).toBeUndefined();
    expect(check.draft).toBe(`$N, ${CHILL(UNDEAD_MAGE)}`);
  });

  it("keeps every fixed phrase in a line: 1063's tauren, in Korean and English", () => {
    const tauren = row(CRONE_KO, TAUREN_DRUID, quest(1063, "accept"));
    expect(tauren.text).toContain("동맹인 $R에게");
    expect(tauren.text).toContain("$R 족장들");
    const orc = row(CRONE_KO, ORC_WARRIOR, quest(1063, "accept"));
    const judged = judgeReaderWords(tauren, [orc]);
    expect(judged?.text).toBe(CRONE_KO);
    // One finding for the word, not one per place it stands.
    expect(judged?.findings).toEqual([
      { tone: "fix", message: '"타우렌" is part of the line, not the player\'s race: 오크 saw the same word here. (4 places)' },
    ]);

    const taurenEn = row(CRONE_EN, { race: "Tauren", class: "Druid" }, quest(1063, "accept"), "enUS");
    const orcEn = row(CRONE_EN, { race: "Orc", class: "Warrior" }, quest(1063, "accept"), "enUS");
    // Four places go back, more than the page can mark, so the edit starts from them instead.
    const check = checkLine({ text: tauren.text, english: CRONE_EN, locale: "koKR", readers: judged });
    expect(check.fix).toBeUndefined();
    expect(check.draft).toBe(CRONE_KO);

    expect(taurenEn.text).toContain("consult the $r elders");
    expect(judgeReaderWords(taurenEn, [orcEn])?.text).toBe(CRONE_EN);
  });

  it("matches a copy whose class took the other form of the particle: 2279", () => {
    const dwarf = row(DISCS(DWARF_WARRIOR, "여"), DWARF_WARRIOR, quest(2279, "complete"));
    const human = row(DISCS(HUMAN_HUNTER, "이여"), HUMAN_HUNTER, quest(2279, "complete"));
    expect(dwarf.text).toContain("대단한 $C여");
    expect(dwarf.text).toContain("바로 $R의 마법적");

    const judged = judgeReaderWords(dwarf, [human]);
    // The class stays a token, since the hunter saw their own class there; the dwarves are the line's.
    expect(judged?.text).toBe(DISCS({ ...DWARF_WARRIOR, class: "$C" }, "여"));
    const check = checkLine({ text: dwarf.text, english: DISCS_ENGLISH, locale: "koKR", readers: judged });
    expect(check.verdict).toBe("fix");
    expect(check.fix?.text).toBe(judged?.text);
  });

  it("leaves a token every other reader saw as their own: 4105's race", () => {
    const human = row(SALVE(HUMAN_MAGE), HUMAN_MAGE, quest(4105, "complete"));
    const dwarf = row(SALVE(DWARF_WARRIOR), DWARF_WARRIOR, quest(4105, "complete"));
    expect(human.text).toContain("일은 $R을");
    expect(judgeReaderWords(human, [dwarf])).toBeNull();
  });

  it("learns nothing from a copy by the same race", () => {
    const mage = row(CHILL(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const rogue = row(CHILL(UNDEAD_ROGUE), UNDEAD_ROGUE, quest(375, "accept"));
    expect(judgeReaderWords(mage, [rogue])).toBeNull();
  });

  it("asks for a look where copies disagree", () => {
    const undead = row(CHILL(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(CHILL(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    // A copy where the word followed the reader, as a line voiced from a wrongly accepted
    // contribution would show it.
    const troll = row(CHILL(TROLL_HUNTER).replace("언데드", "트롤"), TROLL_HUNTER, quest(375, "accept"));

    const judged = judgeReaderWords(undead, [orc, troll]);
    expect(judged?.text).toBe(undead.text);
    expect(judged?.findings).toEqual([
      {
        tone: "info",
        message:
          'Players disagree on "언데드": 오크 saw it as written, 트롤 saw their own race. Check whether it is the player\'s race ($R) or part of the line.',
      },
    ]);
    const check = checkLine({ text: undead.text, english: null, locale: "koKR", readers: judged });
    expect(check.verdict).toBe("look");
    expect(check.fix).toBeUndefined();
  });

  it("keeps a one-click fix of its own beside a disagreement", () => {
    const line = (reader: Reader, army: string) => `${reader.class}, ${CHILL(reader).replace("언데드", army)}`;
    const undead = row(line(UNDEAD_MAGE, "언데드"), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(line(ORC_WARRIOR, "언데드"), ORC_WARRIOR, quest(375, "accept"));
    const troll = row(line(TROLL_HUNTER, "트롤"), TROLL_HUNTER, quest(375, "accept"));
    expect(undead.text).toMatch(/^\$C, .*강력한 \$R 군대/);

    const check = checkLine({
      text: undead.text,
      english: "$N, I sewed body bags for the fallen soldiers of the $R army.",
      locale: "koKR",
      readers: judgeReaderWords(undead, [orc, troll]),
    });
    expect(check.findings.map((finding) => finding.tone)).toEqual(["info", "fix"]);
    expect(check.fix).toEqual({ removed: "$C", added: "$N", text: undead.text!.replace("$C", "$N") });
  });

  it("pairs a gossip line only with copies of the same line: NPC 4262's Warrior's Terrace", () => {
    const where = {};
    const terrace = "누구를 찾고 있는지 알겠어요. 전사의 정원에 있는 브로군 스톤쉴드에게 가보십시오.";
    const warrior = row(terrace, DWARF_WARRIOR, where);
    const mage = row(terrace, HUMAN_MAGE, where);
    // Another of the same sentinel's lines, from a mage: same key, nothing to say about this one.
    const other = row(
      "저희 파수꾼들도 대부분 일예니아 문파이어에게 무기 훈련을 받았습니다. 새로운 무기의 사용법을 배우고 싶다면 전사의 정원으로 일예니아를 찾아가보십시오.",
      HUMAN_MAGE,
      where,
    );
    expect(warrior.text).toContain("$C의 정원");

    expect(judgeReaderWords(warrior, [other])).toBeNull();
    expect(judgeReaderWords(warrior, [other, mage])?.text).toBe(mage.text);
  });

  it("leaves a row whose text no longer reads as intake wrote it", () => {
    const undead = row(CHILL(UNDEAD_MAGE), UNDEAD_MAGE, quest(375, "accept"));
    const orc = row(CHILL(ORC_WARRIOR), ORC_WARRIOR, quest(375, "accept"));
    expect(judgeReaderWords({ ...undead, text: `${undead.text} ` }, [orc])).toBeNull();
    expect(judgeReaderWords({ ...undead, text: undead.text!.replace("수선해", "고쳐") }, [orc])).toBeNull();
  });

  it("gives up on a near-miss copy at once", () => {
    const where = quest(9124, "accept");
    const warrior = row("전사 전사 전사 전사 전사 전사 X", ORC_WARRIOR, where);
    const pasted = row(`${Array(200).fill("a").join(" ")} Y`, UNDEAD_MAGE, where);
    expect(warrior.text).toBe("$C $C $C $C $C $C X");

    const started = performance.now();
    expect(judgeReaderWords(warrior, [pasted])).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("counts the two zhCN branches that say 天裔 as one race", () => {
    // 战士 is the line's own; 天裔 is the reader's race, which either branch's client shows.
    const line = "天裔，战士的训练场就在城门附近。";
    const where = quest(9123, "accept");
    const warrior = row(line, { race: "高阶会天裔", class: "战士", classID: "1" }, where, "zhCN");
    const mage = row(line, { race: "塑风者天裔", class: "法师", classID: "8" }, where, "zhCN");
    expect(warrior.text).toBe("$R，$C的训练场就在城门附近。");
    expect(mage.text).toBe("$R，战士的训练场就在城门附近。");

    expect(judgeReaderWords(warrior, [mage])?.text).toBe("$R，战士的训练场就在城门附近。");
  });

  it("counts the two koKR branches that say 스카이본 as one race", () => {
    // 전사 is the line's own; 스카이본 is the reader's race, which either branch's client shows.
    const line = "스카이본이여, 전사의 훈련장은 성문 근처에 있소.";
    const where = quest(9123, "accept");
    const warrior = row(line, { race: "고등 마법원 스카이본", class: "전사", classID: "1" }, where);
    const mage = row(line, { race: "바람구체자 스카이본", class: "마법사", classID: "8" }, where);

    expect(judgeReaderWords(warrior, [mage])?.text).toBe("$R이여, 전사의 훈련장은 성문 근처에 있소.");
  });

  it.each([
    ["koKR", "고등 마법원 스카이본", "바람구체자 스카이본", "의 장로를 찾으시오."],
    ["zhCN", "高阶会天裔", "塑风者天裔", "的长老在等你。"],
  ])("puts a %s branch's full name back where the other branch saw it too", (locale, mine, theirs, rest) => {
    const line = `${mine}${rest}`;
    const where = quest(9123, "accept");
    const reader = row(line, { race: mine, class: "전사", classID: "1" }, where, locale);
    const other = row(line, { race: theirs, class: "전사", classID: "1" }, where, locale);
    expect(reader.text).toBe(`$R${rest}`);

    expect(judgeReaderWords(reader, [other])?.text).toBe(line);
  });

  it("puts 스카이본 back where a reader of another race saw it too", () => {
    const line = "스카이본의 유적을 조사하시오.";
    const where = quest(9123, "accept");
    const skyborne = row(line, { race: "고등 마법원 스카이본", class: "전사", classID: "1" }, where);
    const orc = row(line, ORC_WARRIOR, where);
    expect(skyborne.text).toBe("$R의 유적을 조사하시오.");

    expect(judgeReaderWords(skyborne, [orc])?.text).toBe(line);
  });
});
