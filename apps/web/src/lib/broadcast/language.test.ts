import { describe, expect, it } from "vitest";

import { detectedLocale, otherLanguage } from "./language";

const row = (text: string, text1 = "") => ({ text, text1 });

const SAMPLES: Record<string, string[]> = {
  enUS: [
    "I would suggest looking in the Cathedral of Light in Cathedral Square.",
    "The auction house is right next to the bank, in the Trade District.",
    "You should speak with the innkeeper if you need a place to rest.",
    "Welcome to my shop, traveler, and please have a look around.",
    "I have not seen my brother since the war began.",
  ],
  deDE: [
    "An welchem Schlachtfeld seid Ihr interessiert?",
    "Das Auktionshaus befindet sich gleich neben der Bank im Handelsdistrikt.",
    "Sprecht mit dem Gastwirt, wenn Ihr einen Platz zum Ausruhen braucht.",
    "Willkommen in meinem Laden, schaut Euch ruhig um.",
    "Ich habe meinen Bruder seit dem Krieg nicht mehr gesehen.",
  ],
  esES: [
    "Lo que buscas es el Centro de Viajeros de Ventormenta.",
    "La casa de subastas está junto al banco, en el Distrito de Mercaderes.",
    "Habla con el tabernero si necesitas un lugar donde descansar.",
    "Bienvenido a mi tienda, viajero, echa un vistazo si quieres.",
    "No he visto a mi hermano desde que empezó la guerra.",
  ],
  frFR: [
    "Allez au quartier des Mages, juste au nord-ouest de la tour.",
    "L'hôtel des ventes se trouve à côté de la banque, dans le quartier commerçant.",
    "Parlez à l'aubergiste si vous avez besoin d'un endroit pour vous reposer.",
    "Bienvenue dans ma boutique, voyageur, n'hésitez pas à regarder.",
    "Je n'ai pas vu mon frère depuis le début de la guerre.",
  ],
  ptBR: [
    "A Catedral da Luz na Praça da Catedral é o lar dos sacerdotes de Ventobravo.",
    "Você pode encontrar a Casa de Leilões no Distrito Comercial, perto do banco.",
    "Fale com o estalajadeiro se você precisa de um lugar para descansar.",
    "Bem-vindo à minha loja, viajante, fique à vontade para olhar.",
    "Não vejo meu irmão desde que a guerra começou.",
  ],
  ruRU: [
    "У него одни из самых быстрых грифонов по эту сторону гор.",
    "Аукционный дом находится рядом с банком в Торговом квартале.",
    "Поговорите с трактирщиком, если вам нужно место для отдыха.",
    "Добро пожаловать в мою лавку, путник, осмотритесь.",
    "Я не видел своего брата с тех пор, как началась война.",
  ],
  koKR: [
    "드워프 지구에서 대성당 광장으로 나가는 통로 부근에 살고 있습니다.",
    "경매장은 상업 지구의 은행 바로 옆에 있습니다.",
    "쉴 곳이 필요하면 여관주인과 이야기해 보세요.",
    "제 가게에 오신 것을 환영합니다. 천천히 둘러보세요.",
    "전쟁이 시작된 뒤로 형을 만나지 못했습니다.",
  ],
  zhCN: [
    "他在法师区，那儿有一间名叫炼金材料店的小商店。",
    "拍卖行就在贸易区的银行旁边。",
    "如果你需要休息的地方，就去找旅店老板谈谈。",
    "欢迎光临我的商店，旅行者，请随便看看。",
    "自从战争开始以后，我就再也没有见过我的兄弟。",
  ],
};
// Each pair is one language to the detector.
const TWINS: Record<string, string> = { esES: "esMX", zhCN: "zhTW" };

describe("otherLanguage", () => {
  it.each(Object.keys(SAMPLES))("tells %s apart from every other client language", (spoken) => {
    const rows = SAMPLES[spoken].map((text) => row(text));
    for (const chosen of Object.keys(SAMPLES)) {
      const found = otherLanguage(chosen, rows);
      if (chosen === spoken) expect(found).toBeNull();
      else expect(found, `${spoken} sent as ${chosen}`).toMatchObject({ sure: true });
    }
    if (TWINS[spoken]) expect(otherLanguage(TWINS[spoken], rows)).toBeNull();
  });

  it("reads the female wording of a row that has only that", () => {
    expect(otherLanguage("enUS", SAMPLES.ptBR.map((text) => row("", text)))).toEqual({ language: "pt", sure: true });
  });

  it("lets a few untranslated rows through, however long they are", () => {
    const long = Array(40).fill(SAMPLES.enUS[0]).join(" ");
    expect(otherLanguage("deDE", [...SAMPLES.deDE.map((text) => row(text)), row(long)])).toBeNull();
  });

  it("is not sure of a language only one or two rows speak", () => {
    for (const count of [1, 2]) {
      const rows = SAMPLES.ptBR.slice(0, count).map((text) => row(text));
      expect(otherLanguage("enUS", rows)).toEqual({ language: "pt", sure: false });
      expect(otherLanguage("ptBR", rows)).toBeNull();
    }
  });

  it("is not sure when rows in other languages make up the count", () => {
    const rows = [...SAMPLES.ptBR.slice(0, 2), SAMPLES.enUS[0]].map((text) => row(text));
    expect(otherLanguage("enUS", rows)).toEqual({ language: "pt", sure: false });
    expect(otherLanguage("enUS", [...rows, row(SAMPLES.ptBR[2])])).toEqual({ language: "pt", sure: true });
  });

  it("does not count rows too short to read with any confidence", () => {
    // Spanish greetings the detector guesses are all Portuguese.
    const vague = ["¿Necesitas algo?", "Saludos, viajera.", "Saludos, joven $c."].map((text) => row(text));
    expect(otherLanguage("esES", vague)).toBeNull();
  });

  it("says nothing about rows with no words", () => {
    expect(otherLanguage("enUS", ["...", "$n!", "?", "!"].map((text) => row(text)))).toBeNull();
  });

  it("reads crafted rows without stalling the server", () => {
    for (const unit of ["<", "$g", "a b c d "]) {
      const rows = Array(200).fill(row(unit.repeat(8000 / unit.length)));
      const start = performance.now();
      otherLanguage("enUS", rows);
      expect(performance.now() - start, `200 rows of ${unit}`).toBeLessThan(1000);
    }
  });
});

describe("detectedLocale", () => {
  it.each(Object.keys(SAMPLES))("names the client language of %s, unless it has a regional twin", (spoken) => {
    expect(detectedLocale(SAMPLES[spoken].map((text) => row(text)))).toBe(TWINS[spoken] ? null : spoken);
  });

  it("names none for too few rows, or for two languages in equal parts", () => {
    expect(detectedLocale(SAMPLES.ptBR.slice(0, 2).map((text) => row(text)))).toBeNull();
    expect(detectedLocale([...SAMPLES.ptBR, ...SAMPLES.enUS].map((text) => row(text)))).toBeNull();
    expect(detectedLocale([])).toBeNull();
  });
});
