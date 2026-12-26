import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { guideRedirects } from "./guides";

const REPO = path.resolve(__dirname, "..", "..", "..", "..");
const BLOB = "https://github.com/rusty-key/spoken-wow/blob/master/";

describe("guide addresses", () => {
  it.each(guideRedirects)("$source leads to a guide that is there", ({ destination }) => {
    expect(destination.startsWith(BLOB)).toBe(true);
    expect(fs.existsSync(path.join(REPO, destination.slice(BLOB.length)))).toBe(true);
  });

  it("has the address the slow reload message shows", () => {
    const lua = fs.readFileSync(path.join(REPO, "addons/Spoken/SlowReload.lua"), "utf8");
    const shown = lua.match(/GUIDE_URL = Spoken\.SITE_URL \.\. "([^"]+)"/)?.[1];
    expect(guideRedirects.map((r) => r.source)).toContain(shown);
  });
});
