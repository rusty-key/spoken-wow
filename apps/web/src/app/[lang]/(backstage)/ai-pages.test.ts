/** A site owner, who passes every grant, still finds no AI page while working in a voice actor team. */
import { describe, expect, it, vi } from "vitest";

const session = { user: { id: "u1", role: "admin" } };
vi.mock("@/lib/session", () => ({ currentSession: async () => session }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/grants/store", () => ({ viewerOf: async () => ({ role: "admin", grants: [] }) }));
vi.mock("@/lib/users/ui-language", () => ({ uiLangOf: async () => null }));
const kind = vi.hoisted(() => ({ aiAllowedIn: vi.fn(async () => false) }));
vi.mock("@/lib/teams/kind", () => kind);

import Lexicon from "./lexicon/page";
import Npcs from "./npcs/page";
import VoiceDesign from "./voices/design/page";
import Voices from "./voices/page";

const params = Promise.resolve({ lang: "enUS" });
const searchParams = Promise.resolve({});

describe("AI pages in a voice actor team", () => {
  it.each([
    ["/voices", () => Voices({ params, searchParams })],
    ["/voices/design", () => VoiceDesign({ params, searchParams } as never)],
    ["/lexicon", () => Lexicon({ params })],
    ["/npcs", () => Npcs({ params, searchParams } as never)],
  ])("%s is not found", async (_, render) => {
    kind.aiAllowedIn.mockClear();
    await expect(render()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    expect(kind.aiAllowedIn).toHaveBeenCalledWith("enUS");
  });
});
