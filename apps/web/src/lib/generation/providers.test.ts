import { describe, expect, it } from "vitest";

import { PROVIDERS, TAKE_PROVIDER_NAME } from "./providers";

describe("a take's provider", () => {
  it("names imported audio for a person", () => {
    expect(TAKE_PROVIDER_NAME.import).toBe("Imported");
  });

  it("is never a generator a key or a queue can choose", () => {
    expect(PROVIDERS).not.toContain("import");
  });
});
