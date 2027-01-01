import { describe, expect, it } from "vitest";

import { genderSplit, genderTemplate, readable, readerSide, restoreClassWords, sameLine, wordDiff } from "./compare";

describe("sameLine", () => {
  it("ignores the corpus's $B breaks and spacing", () => {
    expect(sameLine("Hello again, $N.$B$BHave you returned?  ", "Hello again, $N.\n\nHave you returned?")).toBe(true);
  });

  it("matches the name slot whatever case the corpus writes it in", () => {
    expect(sameLine("Trouble with him, $n?", "Trouble with him, $N?")).toBe(true);
  });

  it("lets a slot the addon put in stand for the corpus's own word", () => {
    // A paladin's client turns every "paladin" into $C, the corpus's own word included.
    expect(sameLine("A Forsaken paladin... here?", "A Forsaken $C... here?")).toBe(true);
    expect(sameLine("Tauren hunt out of necessity.", "$R hunt out of necessity.")).toBe(true);
    expect(sameLine("For the Night Elf people.", "For the $R people.")).toBe(true);
  });

  it("lets a corpus slot stand for a name the client failed to put back", () => {
    expect(sameLine("¿Has rescatado mis libros, $N?", "¿Has rescatado mis libros, Index?")).toBe(true);
  });

  it("takes one side of every $G, as one player's client does", () => {
    const template = "Hello, $gsir:madam;! You are $Gthe one:the one; I want. $Gbrave:bold;!";
    expect(sameLine(template, "Hello, sir! You are the one I want. brave!")).toBe(true);
    expect(sameLine(template, "Hello, madam! You are the one I want. bold!")).toBe(true);
    expect(sameLine(template, "Hello, sir! You are the one I want. bold!")).toBe(false);
  });

  it("takes a side of $u as of $G", () => {
    expect(sameLine("Seid gegrüßt, $uReisender:Reisende;.", "Seid gegrüßt, Reisende.")).toBe(true);
  });

  it("matches a client that left $G unexpanded", () => {
    expect(sameLine("Go, $gUm caçador:Uma caçadora;.", "Go, $gUm caçador:Uma caçadora;.")).toBe(true);
  });

  it("ignores letter case", () => {
    expect(sameLine("Bring the tumor endurecido.", "Bring the Tumor Endurecido.")).toBe(true);
  });

  it("tells a changed word apart", () => {
    expect(sameLine("Turn right. It is safer.", "Turn left. It is safer.")).toBe(false);
    expect(sameLine("I'm busy settling in and learning.", "I'm busy learning.")).toBe(false);
  });

  it("counts punctuation", () => {
    expect(sameLine("The Argent Dawn - and the rest.", "The Argent Dawn: and the rest.")).toBe(false);
  });

  it("does not let a slot swallow punctuation", () => {
    expect(sameLine("Hello, $N!", "Hello, friend, you!")).toBe(false);
  });

  it("lets an objective's amount stand for the number the client printed", () => {
    const writ = "<Penned in faded ink, the note is requesting $2oa Draught of Water Breathing.>";
    expect(sameLine(writ, "<Penned in faded ink, the note is requesting 1 Draught of Water Breathing.>")).toBe(true);
    expect(sameLine(writ, "<Penned in faded ink, the note is requesting 20 Draught of Water Breathing.>")).toBe(true);
    expect(sameLine(writ, "<Penned in faded ink, the note is requesting some Draught of Water Breathing.>")).toBe(false);
    expect(sameLine(writ, "<Penned in faded ink, the note is requesting 1 2 Draught of Water Breathing.>")).toBe(false);
  });

  it("does not let a client's unfilled amount pass for our number", () => {
    expect(sameLine("Bring me 20 Draught of Water Breathing.", "Bring me $2oa Draught of Water Breathing.")).toBe(false);
  });

  it("still tells a changed fixed number apart", () => {
    expect(sameLine("Bring me 10 pelts.", "Bring me 12 pelts.")).toBe(false);
  });

  it("lets frFR's $cs stand for the class plural the client printed", () => {
    expect(sameLine("Les $cs de la Main d'argent.", "Les paladins de la Main d'argent.")).toBe(true);
    expect(sameLine("Les $cs de la Main d'argent.", "Les démonistes de la Main d'argent.")).toBe(true);
  });

  it("still asks for the s of $cs", () => {
    expect(sameLine("Les $cs sont là.", "Les paladin sont là.")).toBe(false);
    expect(sameLine("Les $cs sont là.", "Les s sont là.")).toBe(false);
    // A paladin's client puts back "paladin", without the s, as $C.
    expect(sameLine("Les $cs sont là.", "Les $C sont là.")).toBe(false);
  });

  it("leaves a plain $c as it was", () => {
    expect(sameLine("Salut, $c.", "Salut, paladin.")).toBe(true);
  });

  it("reads a Korean ending glued to a slot as the end of the word the slot stands for", () => {
    expect(sameLine("스카이본들이 왔다.", "$R들이 왔다.")).toBe(true);
    expect(sameLine("나이트 엘프에게 전하게.", "$R에게 전하게.")).toBe(true);
    expect(sameLine("$N님, 어서 오세요.", "홍길동님, 어서 오세요.")).toBe(true);
  });

  it("takes either form of a Korean particle after a slot", () => {
    expect(sameLine("$C을 찾게.", "$C를 찾게.")).toBe(true);
    expect(sameLine("$N이 왔군.", "$N가 왔군.")).toBe(true);
    expect(sameLine("$R은 강하다.", "타우렌는 강하다.")).toBe(true);
    expect(sameLine("$C|1이여;여;, 오게.", "$C여, 오게.")).toBe(true);
    expect(sameLine("$C|1이여;여;, 오게.", "$C이여, 오게.")).toBe(true);
    expect(sameLine("$C|1이여;여;, 오게.", "사제여, 오게.")).toBe(true);
    expect(sameLine("훌륭한 $C|1이로군;로군;.", "훌륭한 $C로군.")).toBe(true);
  });

  it("still asks for the ending, and for a word before it", () => {
    expect(sameLine("스카이본의 땅이다.", "$R들 땅이다.")).toBe(false);
    expect(sameLine("스카이본이 왔다.", "$R은 왔다.")).toBe(false);
    expect(sameLine("스카이본이 왔다.", "$R들이 왔다.")).toBe(false);
    expect(sameLine("들이 왔다.", "$R들이 왔다.")).toBe(false);
    expect(sameLine("$R들이 왔다.", "$R이 왔다.")).toBe(false);
    expect(sameLine("$C|1이여;여;, 오게.", "$C님, 오게.")).toBe(false);
    expect(sameLine("$C|1이여;여;, 오게.", "$C, 오게.")).toBe(false);
    // Only a particle that is the whole ending has another form.
    expect(sameLine("$N이다.", "$N가다.")).toBe(false);
  });

  it("matches a particle escape the client left unfilled after the reader's own word", () => {
    expect(sameLine("작은 $R|1이;가; 보인다!", "작은 스카이본|1이;가; 보인다!")).toBe(true);
    expect(sameLine("젊은 $C|1이여;여;.", "젊은 사냥꾼|1이여;여;.")).toBe(true);
    expect(sameLine("젊은 $C.", "젊은 사냥꾼|1이여;여;.")).toBe(false);
  });

  it("takes no other form of a particle from a word that stands alone", () => {
    expect(sameLine("$N 이 땅을 지켜라.", "$N가 땅을 지켜라.")).toBe(false);
    expect(sameLine("$N가 땅을 지켜라.", "$N 이 땅을 지켜라.")).toBe(false);
  });

  it("keeps apart two endings that only share a third form", () => {
    expect(sameLine("$N이야.", "$N아.")).toBe(false);
    expect(sameLine("$N이야.", "$N야.")).toBe(true);
    expect(sameLine("$N아.", "$N야.")).toBe(true);
  });

  it("ignores the space before a Korean ending, as any other", () => {
    expect(sameLine("$N 님, 어서 오세요.", "$N님, 어서 오세요.")).toBe(true);
  });
});

describe("readable", () => {
  it("turns $B into line breaks", () => {
    expect(readable("One.$B$BTwo.")).toBe("One.\n\nTwo.");
  });
});

describe("wordDiff", () => {
  it("marks the words each side lacks, one run per phrase", () => {
    const diff = wordDiff("I'm busy settling in and learning about elementals.", "I'm busy learning about elementals.");
    expect(diff.before).toEqual([
      { text: "I'm busy ", changed: false },
      { text: "settling in and", changed: true },
      { text: " learning about elementals.", changed: false },
    ]);
    expect(diff.after).toEqual([{ text: "I'm busy learning about elementals.", changed: false }]);
  });

  it("does not mark a change of case", () => {
    expect(wordDiff("Hello, $n.", "Hello, $N.").after).toEqual([{ text: "Hello, $N.", changed: false }]);
  });

  it("marks only the characters that differ in Chinese, which has no spaces", () => {
    const diff = wordDiff("歡迎，小夥子。$n，你好！", "歡迎，姑娘。$N，你好！");
    expect(diff.before).toEqual([
      { text: "歡迎，", changed: false },
      { text: "小夥子", changed: true },
      { text: "。$n，你好！", changed: false },
    ]);
    expect(diff.after).toEqual([
      { text: "歡迎，", changed: false },
      { text: "姑娘", changed: true },
      { text: "。$N，你好！", changed: false },
    ]);
  });

  it("marks a swapped word on both sides and keeps each side's spacing", () => {
    const diff = wordDiff("Turn right.\n\nGo.", "Turn left.  Go.");
    expect(diff.before).toEqual([
      { text: "Turn ", changed: false },
      { text: "right.", changed: true },
      { text: "\n\nGo.", changed: false },
    ]);
    expect(diff.after).toEqual([
      { text: "Turn ", changed: false },
      { text: "left.", changed: true },
      { text: "  Go.", changed: false },
    ]);
  });
});

describe("restoreClassWords", () => {
  const corpus =
    "There's a priest out in the mountains that belongs to an organization called the Argent Dawn.$B$BFather Gavin, $c, is a friend.";

  it("puts back the word the corpus has where the player's class was made a slot", () => {
    expect(
      restoreClassWords(
        "There's a $c out in the mountains that belongs to an organization called the Argent Dawn. Father Gavin, $c, is a friend of mine.",
        corpus,
      ),
    ).toBe(
      "There's a priest out in the mountains that belongs to an organization called the Argent Dawn. Father Gavin, $c, is a friend of mine.",
    );
  });

  it("keeps the corpus's spelling of a capitalised slot and a two-word class", () => {
    expect(restoreClassWords("$C of the Light, hear me.", "Priest of the Light, hear me.")).toBe(
      "Priest of the Light, hear me.",
    );
    expect(restoreClassWords("Every $c knows it.", "Every demon hunter knows it.")).toBe("Every demon hunter knows it.");
  });

  it("puts back frFR's plural slot only where the corpus word ends in an s", () => {
    expect(restoreClassWords("Les $cs de l'Alliance.", "Les paladins de l'Alliance.")).toBe("Les paladins de l'Alliance.");
    expect(restoreClassWords("Les $cs de l'Alliance.", "Les paladin de l'Alliance.")).toBe("Les $cs de l'Alliance.");
  });

  it("leaves a slot whose neighbours the corpus does not have", () => {
    expect(restoreClassWords("A new line for the $c alone.", corpus)).toBe("A new line for the $c alone.");
  });

  it("leaves a slot where the corpus has more than a class's words", () => {
    expect(restoreClassWords("Go see the $c now.", "Go see the old man by the river now.")).toBe("Go see the $c now.");
  });

  it("puts a class word back with the Korean ending glued to it", () => {
    expect(restoreClassWords("이 $C들은 강하다.", "이 사제들은 강하다.")).toBe("이 사제들은 강하다.");
    expect(restoreClassWords("이 $C들은 강하다.", "이 사제 들은 강하다.")).toBe("이 사제들은 강하다.");
    expect(restoreClassWords("그는 $C가", "그는 사제가")).toBe("그는 사제가");
    expect(restoreClassWords("이 $C들은 강하다.", "이 사제의 힘은 강하다.")).toBe("이 $C들은 강하다.");
    expect(restoreClassWords("어서 오게, $C여.", "어서 오게, $c|1이여;여;.")).toBe("어서 오게, $C여.");
  });
});

describe("genderTemplate", () => {
  const male = "'Ey boss-mon, ya need help from ol' Tan'jani?";
  const female = "'Ey boss-lady, ya need help from ol' Tan'jani?";

  it("branches the words two readers were shown differently, and keeps the rest as it is", () => {
    expect(genderTemplate(male, female)).toBe("'Ey $Gboss-mon:boss-lady;, ya need help from ol' Tan'jani?");
  });

  it("reads back as each reader was shown it", () => {
    for (const [m, f] of [
      [male, female],
      ["Bonjour, aventurier.\n\nTu es prêt ?", "Bonjour, aventurière.\n\nTu es prête ?"],
      ["Hail, brother and friend.", "Hail, dear sister and friend."],
      ["You are a brave hero.", "You are a wise hero."],
    ]) {
      const template = genderTemplate(m, f)!;
      expect(template.replace(/\$G([^:;]*):([^;]*);/g, "$1")).toBe(m);
      expect(template.replace(/\$G([^:;]*):([^;]*);/g, "$2")).toBe(f);
    }
  });

  it("branches each run apart", () => {
    expect(genderTemplate("Bonjour, aventurier. Tu es prêt ?", "Bonjour, aventurière. Tu es prête ?")).toBe(
      "Bonjour, $Gaventurier:aventurière;. Tu es $Gprêt:prête; ?",
    );
  });

  it("is nothing where the texts differ only in spacing or case", () => {
    expect(genderTemplate("Hail, friend.", "hail,  friend.")).toBe(null);
  });

  it("is nothing where a differing run holds what a branch cannot", () => {
    expect(genderTemplate("Go: now.", "Go; now.")).toBe(null);
  });

  it("is nothing where one side only adds words, which leaves the other side of the branch empty", () => {
    expect(genderTemplate("You are a brave hero.", "You are a hero.")).toBe(null);
    expect(genderTemplate("Thank you, sir, truly.", "Thank you, truly.")).toBe(null);
  });

  it("is nothing where a differing run crosses a sentence's end", () => {
    expect(genderTemplate("Hail, lad. Come here.", "Hail, lass. Go there.")).toBe(null);
  });
});

describe("readerSide", () => {
  it("is the reader's gender where only the other has seen our text", () => {
    expect(readerSide("f", ["m"])).toBe("f");
    expect(readerSide("m", ["f"])).toBe("m");
  });

  it("is nothing where the reader's gender has seen ours too, or no one has, or the reader is unknown", () => {
    expect(readerSide("f", ["f"])).toBe(null);
    expect(readerSide("f", ["f", "m"])).toBe(null);
    expect(readerSide("f", [])).toBe(null);
    expect(readerSide(null, ["m"])).toBe(null);
  });
});

describe("genderSplit", () => {
  it("puts theirs on the side the moderator picks, whoever saw either", () => {
    expect(genderSplit("Kill six.", "Kill seven.", "f")).toBe("Kill $Gsix:seven;.");
    expect(genderSplit("Kill six.", "Kill seven.", "m")).toBe("Kill $Gseven:six;.");
  });

  it("offers nothing over a line that already branches", () => {
    expect(genderSplit("Hail, $glad:lass;.", "Hail, friend.", "f")).toBe(null);
  });
});
