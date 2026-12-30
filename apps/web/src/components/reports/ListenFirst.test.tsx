// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { formatEnvelope } from "@/lib/contributions/envelope";

import ListenFirst from "./ListenFirst";

const game = vi.hoisted(() => ({ raw: null as string | null }));
vi.mock("./useGameContext", () => ({ useGameContext: () => game.raw }));
afterEach(cleanup);

const reported = (fields: Record<string, string>) =>
  formatEnvelope({
    source: "bosses",
    fields: { addon: "Spoken_Bosses/3.14.0", locale: "enUS", map: "36", key: "edwin vancleef", ...fields },
    text: null,
  });

test("a boss's story no installed pack had says which pack to get", () => {
  game.raw = reported({});
  render(<ListenFirst source="bosses" />);
  expect(screen.getByText("Your game played no voice pack for this story")).toBeTruthy();
  expect(screen.getByRole("link", { name: "CurseForge" }).getAttribute("href")).toMatch(/\/spoken-audio-bosses$/);
});

test("one a pack played asks for a listen, as before", () => {
  game.raw = reported({ packFolder: "SpokenBossesAudio" });
  render(<ListenFirst source="bosses" />);
  expect(screen.getByText("Important: listen first")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "CurseForge" })).toBeNull();
});
