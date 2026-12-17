import { describe, expect, it } from "vitest";

import { donationUrl } from "./url";

describe("donationUrl", () => {
  it("keeps an https page on a donation service, with or without www", () => {
    expect(donationUrl("https://ko-fi.com/voixfr")).toBe("https://ko-fi.com/voixfr");
    expect(donationUrl(" https://www.buymeacoffee.com/team ")).toBe("https://www.buymeacoffee.com/team");
    expect(donationUrl("https://github.com/sponsors/team")).toBe("https://github.com/sponsors/team");
  });

  it("refuses anything else", () => {
    for (const bad of [
      "http://ko-fi.com/voixfr",
      "https://ko-fi.com/",
      "https://ko-fi.com",
      "https://evil.example/ko-fi.com/x",
      "https://ko-fi.com.evil.example/x",
      "https://github.com/team",
      "https://user:pw@ko-fi.com/x",
      "https://ko-fi.com:8443/x",
      "https://ko-fi.com/a|cffff0000",
      "javascript:alert(1)",
      `https://ko-fi.com/${"x".repeat(200)}`,
      `https://ko-fi.com/${"é".repeat(90)}`,
      null,
    ]) {
      expect(donationUrl(bad), String(bad)).toBeNull();
    }
  });
});
