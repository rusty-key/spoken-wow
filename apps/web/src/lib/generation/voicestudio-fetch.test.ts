import { describe, expect, it } from "vitest";

const { publicFetch } = await import("./voicestudio-fetch");

const failure = (url: string) => publicFetch(url).then(() => null, (error: Error) => error);
const reason = (error: Error | null) => (error?.cause instanceof Error ? error.cause.message : error?.message);

describe("fetching a VoiceStudio service", () => {
  it("refuses a hostname that resolves to a private address", async () => {
    expect(reason(await failure("https://localhost:8443/v1/audio/voices"))).toMatch(/resolves to a private address/);
  });

  it.each([
    "https://127.0.0.1",
    "https://10.0.0.5",
    "https://172.20.1.1",
    "https://192.168.1.10",
    "https://169.254.169.254",
    "https://100.101.102.103",
    "https://0.0.0.0",
    "https://198.18.0.1",
    "https://240.0.0.1",
    "https://[::1]",
    "https://[fd00::1]",
    "https://[fe80::1]",
    "https://[ff02::1]",
    "https://[::ffff:127.0.0.1]",
    "https://[::7f00:1]",
    "https://[64:ff9b::a00:1]",
    "https://[2002:a9fe:a9fe::1]",
    "https://[2001:0:4136:e378::1]",
    "https://[fec0::1]",
  ])("refuses the private address %s", async (url) => {
    expect(reason(await failure(`${url}/v1/audio/voices`))).toMatch(/is a private address/);
  });
});
