import { test } from "node:test";
import assert from "node:assert/strict";

import { normaliseText, shownPage, writtenPage, spokenText, spokenLines, isGeneratable, spokenWithTitle } from "./text.mjs";

test("CRLF becomes a newline", () => {
  assert.equal(normaliseText("Ola Morgan,\r\n\r\nOs negocios"), "Ola Morgan,\n\nOs negocios");
});

test("$B and $b are newlines, whatever their case", () => {
  assert.equal(normaliseText("Line one$BLine two$bLine three"), "Line one\nLine two\nLine three");
});

test("trailing whitespace on a line goes, blank runs collapse to one blank line", () => {
  assert.equal(normaliseText("One   \n\n\n\nTwo\n\n"), "One\n\nTwo");
});

test("spoken text drops the HTML the signed pages carry", () => {
  assert.equal(spokenText("<HTML><BODY><H1>Ledger</H1>Three crates.</BODY></HTML>"), "Ledger Three crates.");
});

test("spoken text shows an entity as its character, and never as a tag", () => {
  assert.equal(spokenText("MILITARY RANKS OF THE HORDE &amp; ALLIANCE"), "MILITARY RANKS OF THE HORDE & ALLIANCE");
  assert.equal(spokenText("<P>1 &lt;b&gt; 2</P>"), "1 <b> 2");
});

test("spoken text reads an aside, set apart by breaks", () => {
  assert.equal(
    spokenText("The Venture Company <illegible text> It would seem.\n\n<several pages appear to be torn out>"),
    "The Venture Company\nillegible text\nIt would seem.\nseveral pages appear to be torn out",
  );
});

test("a page that is only an aside is voiced", () => {
  assert.deepEqual(isGeneratable("<The rest of the book is blank>"), { generatable: true, skipReason: null });
});

test("spoken text drops esMX's <nombre> rather than saying it", () => {
  assert.equal(spokenText("Ya no somos víctimas, <nombre>. Somos"), "Ya no somos víctimas, . Somos");
});

test("a signed page is stored as lines, with no tags", () => {
  assert.equal(
    normaliseText(
      '<HTML>\n<BODY>\n<H1 align="center">RANKS</H1><BR/>\n<IMG src="Interface\\PvPRank14"/><BR/>\n' +
        '<P align="right">Grand Marshal</P><BR/><BR/>\n<P>Horde &amp; Alliance</P></BR>\n</BODY>\n</HTML>',
    ),
    "RANKS\n\nGrand Marshal\n\nHorde & Alliance",
  );
});

test("a stored signed page normalises to itself, an escaped tag included", () => {
  const once = normaliseText("<P>1 &lt;b&gt; 2</P>");
  assert.equal(once, "1 &lt;b&gt; 2");
  assert.equal(normaliseText(once), once);
});

test("a page with no markup keeps its asides in storage", () => {
  assert.equal(normaliseText("Imagine if <illegible text> Hahaha!\n\nMore."), "Imagine if <illegible text> Hahaha!\n\nMore.");
  assert.equal(normaliseText("<plusieurs pages>"), "<plusieurs pages>");
});

test("spoken text keeps ordinary prose untouched apart from newlines", () => {
  assert.equal(spokenText("Dear sir,\n\nThe rains have come."), "Dear sir, The rains have come.");
});

test("an empty page is not generatable", () => {
  assert.deepEqual(isGeneratable(""), { generatable: false, skipReason: "empty" });
});

test("a placeholder page is not generatable", () => {
  assert.deepEqual(isGeneratable("Missing Text"), { generatable: false, skipReason: "placeholder" });
});

test("a page holding a substitution token is not generatable", () => {
  assert.deepEqual(isGeneratable("Greetings, $N."), { generatable: false, skipReason: "substitution" });
});

test("a page holding a declension escape is not generatable", () => {
  assert.deepEqual(isGeneratable("Приветствую, |3-6(Друид)."), { generatable: false, skipReason: "substitution" });
});

test("a page holding any other client escape is not generatable", () => {
  assert.deepEqual(isGeneratable("Bonjour, |2 orc."), { generatable: false, skipReason: "substitution" });
  assert.deepEqual(isGeneratable("Fin.|n"), { generatable: false, skipReason: "substitution" });
});

test("ordinary prose is generatable", () => {
  assert.deepEqual(isGeneratable("The rains have come."), { generatable: true, skipReason: null });
});

test("a title is read ahead of the page, closed with a full stop and a break", () => {
  assert.equal(spokenWithTitle("Letter to Ello", "The letters\n\nflicker."), "Letter to Ello.\nThe letters flicker.");
});

test("a title that already ends a sentence gets no second stop", () => {
  assert.equal(spokenWithTitle("For the Light!", "Brothers,"), "For the Light!\nBrothers,");
});

test("a page that opens with its own title is not given it twice", () => {
  assert.equal(spokenWithTitle("Fellari Swiftarrow", "Fellari Swiftarrow\n\nRanger Captain"), "Fellari Swiftarrow Ranger Captain");
  assert.equal(
    spokenWithTitle("A Treatise on Military Ranks", '<H1 align="center">A TREATISE ON MILITARY RANKS</H1>'),
    "A TREATISE ON MILITARY RANKS",
  );
});

test("the comparison is not limited to ASCII", () => {
  assert.equal(spokenWithTitle("Записка Зама", "Записка Зама\n\nАптекарь"), "Записка Зама Аптекарь");
});

test("no title, just the spoken page", () => {
  assert.equal(spokenWithTitle("", "Dear sir,\n\nHello."), "Dear sir, Hello.");
  assert.equal(spokenWithTitle("   ", "Dear sir,"), "Dear sir,");
});

test("shownPage keeps a page's paragraphs and cleans what the narrator would not say", () => {
  assert.equal(shownPage("First.$B$BSecond &amp; <nombre>last.", "enUS"), "First.\n\nSecond &  last.");
});

test("an aside whose first word is a tag's name is kept", () => {
  for (const aside of [
    "<A solitary bandit sits on the edge of the precipice.>",
    "<a rough image of a dwarf face takes up most of the note>",
    "<A'dals Stimme summt melodisch in Eurem Geist.>",
    "<Brûlotin a du mal à retenir un sourire.>",
    "<Pé-sujo arranca a poção da sua mão.>",
    "<bản dịch không rõ lắm>",
  ]) {
    assert.equal(normaliseText(aside), aside);
    assert.equal(normaliseText(`<P align="left">One</P>${aside}<BR/>Two`), `One\n${aside}\nTwo`);
  }
});

test("a tag is markup bare, closed or with attributes", () => {
  for (const tag of ["<a>", "</a>", "<BR />", '<a href="x">', '<IMG condition="is_sd" src="x"/>', "<p align = left>"]) {
    assert.equal(normaliseText(`${tag}word`), "word");
  }
});

test("shownPage lays a signed page out as lines", () => {
  assert.equal(shownPage("<HTML><BODY><P>One</P><BR/><P>Two</P></BODY></HTML>", "enUS").includes("<"), false);
});

test("shownPage says tokens as the voice does", () => {
  assert.equal(shownPage("Hallo, $N.", "deDE"), "Hallo, Abenteurer.");
});

test("spokenLines keeps a page's paragraphs and line breaks apart, for a model that reads it whole", () => {
  // b:317, Sully Balloo's letter.
  assert.equal(
    spokenLines("저습지의 던 모드르에서\n\n사랑하는 사라에게,\n수일 안으로   이동해야 할 것 같소."),
    "저습지의 던 모드르에서\n\n사랑하는 사라에게,\n수일 안으로 이동해야 할 것 같소.",
  );
});

test("spokenLines puts an aside on a line of its own without turning a line break into a paragraph", () => {
  assert.equal(spokenLines("The Venture Company <illegible text> It would"), "The Venture Company\nillegible text\nIt would");
  assert.equal(spokenLines("First\n<smudged>\nSecond"), "First\nsmudged\nSecond");
});

test("spokenText is unchanged by the line-kept form beside it", () => {
  assert.equal(spokenText("Dear Sara,\nI write.\n\nGo."), "Dear Sara, I write. Go.");
});

test("a first page sent with its lines kept still opens with its title", () => {
  assert.equal(spokenWithTitle("Letter to Ello", "The letters\n\nflicker.", spokenLines), "Letter to Ello.\nThe letters\n\nflicker.");
});

test("a text pack's page keeps its paragraphs and its player tokens", () => {
  assert.equal(writtenPage("Hola, $$N.$B$BTom &amp; $gamigo:amiga;."), "Hola, $N.\n\nTom & $gamigo:amiga;.");
});
