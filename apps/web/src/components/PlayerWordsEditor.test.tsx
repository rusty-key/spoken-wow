// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "./LangProvider";
import PlayerWordsEditor from "./PlayerWordsEditor";

const address = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => address.path, useRouter: () => ({ refresh: () => {} }) }));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const forms = { name: "Abenteurer", race: "Mensch" };

async function savedFrom(path: string) {
  address.path = path;
  render(
    <LangProvider lang="deDE">
      <PlayerWordsEditor lang="deDE" initial={{ m: forms, f: forms }} defaults={null} saved={false} />
    </LangProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  return new URL(String(fetchMock.mock.calls[0][0]), "http://localhost").searchParams.get("team");
}

test("saves into the team whose page it is, so Retail's words never land in Classic's", async () => {
  expect(await savedFrom("/retail-de/deDE/languages/player-words")).toBe("retail-de");
});

test("names no team on the core team's page", async () => {
  expect(await savedFrom("/deDE/languages/player-words")).toBeNull();
});
