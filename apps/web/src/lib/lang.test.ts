import { afterEach, describe, expect, it } from "vitest";

import { LOCALES as PIPELINE_LOCALES } from "@tools/lib/locales.mjs";

import {
  allLangs,
  BASE_LANG,
  BUILTIN,
  clientLang,
  cjkFace,
  interfaceFace,
  elevenLabsCode,
  isClientLang,
  isLang,
  langName,
  langTag,
  registerLanguages,
  registeredExtras,
} from "./lang";

describe("the site's language list", () => {
  // The site restates the list as a literal to get a type out of it. A code added to the
  // pipeline and not here would be a language packs could be built in and the site could not
  // show; one added here and not there, a URL prefix with nothing behind it.
  it("is the pipeline's list, in the pipeline's order", () => {
    expect(
      BUILTIN.map((locale) => ({
        code: locale.code,
        name: locale.name,
        bcp47: locale.bcp47,
        elevenLabs: locale.provider,
      })),
    ).toEqual(
      PIPELINE_LOCALES.map(({ code, name, bcp47, elevenLabs }) => ({ code, name, bcp47, elevenLabs })),
    );
  });

  it("takes a contribution's language only from a client that exists", () => {
    expect(clientLang("enGB")).toBe("enUS");
    expect(clientLang("ptBR")).toBe("ptBR");
    // Nothing the game wrote says plPL: an envelope that does was made by hand.
    expect(clientLang("plPL")).toBeNull();
    expect(clientLang("xxYY")).toBeNull();
  });

  it("starts from English", () => {
    expect(BASE_LANG).toBe("enUS");
    expect(BUILTIN[0].code).toBe(BASE_LANG);
  });

  it("accepts a code only in its exact spelling", () => {
    expect(isLang("ptBR")).toBe(true);
    // A region-less or lower-cased code is a different language as far as a pack folder is
    // concerned (esES and esMX are two), so nothing normalises it into one.
    expect(isLang("pt")).toBe(false);
    expect(isLang("ptbr")).toBe(false);
    expect(isLang(undefined)).toBe(false);
  });

  it("names the page's language for <html lang>", () => {
    expect(langTag("ptBR")).toBe("pt-BR");
  });
});

describe("the language registry", () => {
  afterEach(() => registerLanguages([]));

  const japanese = { code: "jaJP", name: "Japanese", native: "日本語", bcp47: "ja-JP", provider: "ja", client: false };
  const hongKong = { code: "zhHK", name: "Chinese (HK)", native: "繁體中文", bcp47: "zh-HK", provider: "zh", client: false };

  it("accepts a language registered at runtime", () => {
    registerLanguages([japanese]);
    expect(isLang("jaJP")).toBe(true);
    expect(langName("jaJP")).toBe("Japanese");
    expect(langTag("jaJP")).toBe("ja-JP");
    expect(elevenLabsCode("jaJP")).toBe("ja");
    expect(isClientLang("jaJP")).toBe(false);
    expect(clientLang("jaJP")).toBeNull();
    expect(allLangs().at(-1)).toBe("jaJP");
    expect(allLangs().slice(0, BUILTIN.length)).toEqual(BUILTIN.map((l) => l.code));
  });

  it("names the face a script needs, and none for the rest", () => {
    registerLanguages([japanese, hongKong]);
    expect(cjkFace("jaJP")).toBe("JP");
    expect(cjkFace("zhCN")).toBe("SC");
    expect(cjkFace("zhTW")).toBe("TC");
    expect(cjkFace("zhHK")).toBe("TC");
    expect(cjkFace("enUS")).toBeNull();
    expect(cjkFace("ruRU")).toBeNull();
  });

  it("leaves a Chinese or Japanese page's own lines to the page's language", () => {
    registerLanguages([japanese]);
    expect(interfaceFace("deDE", "zhCN")).toBe("SC");
    expect(interfaceFace("zhTW", "zhCN")).toBeNull();
    expect(interfaceFace("zhCN", "jaJP")).toBeNull();
    expect(interfaceFace("deDE", "enUS")).toBeNull();
  });

  it("never lets a registration overwrite a built-in", () => {
    registerLanguages([{ ...japanese, code: "deDE", name: "Wrong" }]);
    expect(langName("deDE")).toBe("German");
    expect(allLangs()).toEqual(BUILTIN.map((l) => l.code));
  });

  it("lists the registered extras without the built-ins, from the registry alone", () => {
    expect(registeredExtras()).toEqual([]);
    registerLanguages([japanese]);
    expect(registeredExtras()).toEqual([japanese]);
  });

  it("replaces the registered languages on each call", () => {
    registerLanguages([japanese]);
    registerLanguages([]);
    expect(isLang("jaJP")).toBe(false);
  });
});

describe("addresses", () => {
  it("leaves English where it always was", async () => {
    const { localeHref } = await import("./lang");
    expect(localeHref("enUS", "/quests?q=1")).toBe("/quests?q=1");
    expect(localeHref("enUS", "/")).toBe("/");
  });

  it("prefixes another language's pages, and nothing else", async () => {
    const { localeHref } = await import("./lang");
    expect(localeHref("ptBR", "/quests?q=1")).toBe("/ptBR/quests?q=1");
    expect(localeHref("ptBR", "/")).toBe("/ptBR");
    expect(localeHref("ptBR", "/api/quests/search")).toBe("/api/quests/search");
    expect(localeHref("ptBR", "https://www.wowhead.com/forever")).toBe("https://www.wowhead.com/forever");
    expect(localeHref("ptBR", "//cdn.example")).toBe("//cdn.example");
  });

  it("takes a prefix off again, and only a real language's", async () => {
    const { stripLang } = await import("./lang");
    expect(stripLang("/ptBR/quests?q=1")).toEqual({ lang: "ptBR", path: "/quests?q=1" });
    expect(stripLang("/ptBR")).toEqual({ lang: "ptBR", path: "/" });
    expect(stripLang("/ptBR?x=1")).toEqual({ lang: "ptBR", path: "/?x=1" });
    expect(stripLang("/quests")).toEqual({ lang: "enUS", path: "/quests" });
    expect(stripLang("/xxYY/quests")).toEqual({ lang: "enUS", path: "/xxYY/quests" });
  });

  it("puts a team that is not the core one before the language, English included", async () => {
    const { localeHref } = await import("./lang");
    expect(localeHref({ lang: "enUS", team: "crew-2" }, "/quests?q=1")).toBe("/crew-2/enUS/quests?q=1");
    expect(localeHref({ lang: "deDE", team: "crew-2" }, "/")).toBe("/crew-2/deDE");
    expect(localeHref({ lang: "deDE", team: null }, "/quests")).toBe("/deDE/quests");
    expect(localeHref({ lang: "enUS", team: null }, "/quests")).toBe("/quests");
    expect(localeHref({ lang: "deDE", team: "crew-2" }, "/api/x")).toBe("/api/x");
  });

  it("takes a team's prefix off with its language", async () => {
    const { stripLang } = await import("./lang");
    expect(stripLang("/crew-2/deDE/quests?q=1")).toEqual({ lang: "deDE", path: "/quests?q=1" });
    expect(stripLang("/crew-2/enUS")).toEqual({ lang: "enUS", path: "/" });
    expect(stripLang("/deDE/npcs")).toEqual({ lang: "deDE", path: "/npcs" });
  });

  it("names a team that is not the core one beside the language, English included", async () => {
    const { withLang } = await import("./lang");
    expect(withLang({ lang: "enUS", team: "crew-2" }, "/api/quests/search?q=1")).toBe("/api/quests/search?q=1&team=crew-2");
    expect(withLang({ lang: "ptBR", team: "crew-2" }, "/api/x#y")).toBe("/api/x?lang=ptBR&team=crew-2#y");
  });

  it("asks an API for a language only when it is not English", async () => {
    const { withLang } = await import("./lang");
    expect(withLang({ lang: "enUS", team: null }, "/api/quests/search?q=1")).toBe("/api/quests/search?q=1");
    expect(withLang({ lang: "ptBR", team: null }, "/api/quests/search?q=1")).toBe("/api/quests/search?q=1&lang=ptBR");
    expect(withLang({ lang: "ptBR", team: null }, "/api/quests/audio/quests/1-accept.mp3")).toBe(
      "/api/quests/audio/quests/1-accept.mp3?lang=ptBR",
    );
  });
});
