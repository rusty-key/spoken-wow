/** What "voice everything this filter matches" quotes: only the barks the queue would take. */
import { expect, it, vi } from "vitest";

const { roster } = vi.hoisted(() => ({ roster: { voices: null as Set<string> | null } }));

const bark = (gameFile: number, voice: string | null) => ({
  id: `n:${gameFile}:orc-male`, gameFile, race: "orc", gender: "male", flavor: null, type: "orc-male",
  kind: "greeting", text: "Hail.", version: 1, voice, sets: [],
  file: voice && `barks/n${gameFile}-${voice}.mp3`, isSaidBy: () => false,
});

vi.mock("@/lib/backstage", () => ({ backstageDenied: async () => null, featureDenied: async () => null }));
vi.mock("@/lib/lang-server", () => ({ langParam: async () => ({ lang: "enUS", denied: null }), worksHere: async () => true }));
vi.mock("@/lib/teams/viewing", () => ({ refuseUnseenTeam: async () => null }));
vi.mock("@/lib/barks/catalogue", () => ({
  voicedCatalogue: async () => [bark(1, "orc-male"), bark(2, "gnome-male"), bark(3, null)],
  barkContext: async () => ({ takes: new Map(), reports: new Map(), dirty: new Set() }),
}));
vi.mock("@/lib/session", () => ({ currentSession: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/generation/voice-ready", () => ({ knownRoster: async () => roster.voices }));

import { GET } from "./route";

const quoted = async () => (await GET(new Request("http://test/?lang=enUS&ids=1"))).json();

it("leaves out a bark whose voice the generator does not have, and says how many", async () => {
  roster.voices = new Set(["orc-male"]);
  expect(await quoted()).toMatchObject({
    ids: ["n:1:orc-male"], total: 1, totalChars: 5, skipped: { "voice-missing": 1 },
  });
});

it("leaves out none when the voices are not known", async () => {
  roster.voices = null;
  expect(await quoted()).toMatchObject({ ids: ["n:1:orc-male", "n:2:orc-male"], skipped: { "voice-missing": 0 } });
});
