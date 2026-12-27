// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { GrantRow } from "@/lib/grants/store";

import UserTable from "./UserTable";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  usePathname: () => "/back",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ authClient: { admin: {} } }));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ grants: [], invites: [] }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const text = (game: "classic" | "retail"): GrantRow => ({
  userId: "u1",
  email: "ana@example.com",
  name: "Ana",
  lang: "deDE",
  capability: "text",
  grantedAt: "2026-11-01T10:00:00.000Z",
  teamSlug: null,
  game,
});

const table = (grants: GrantRow[]) =>
  render(
    <UserTable
      users={[{ id: "u1", name: "Ana", email: "ana@example.com", role: "member" }]}
      grants={grants}
      currentUserId="me"
      keyedUserIds={[]}
      q=""
      sort={{ column: "joined", direction: "desc" }}
      page={{ page: 1, pageCount: 1 }}
    />,
  );

test("names the game of each text grant, and takes away the one clicked", async () => {
  table([text("classic"), text("retail")]);
  await userEvent.click(screen.getByRole("button", { name: /^Remove .*Classic/ }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const params = new URL(fetchMock.mock.calls[0][0], "http://localhost").searchParams;
  expect([params.get("capability"), params.get("game")]).toEqual(["text", "classic"]);
});

test("offers the text of the game not held yet, and gives it for that game", async () => {
  table([text("classic")]);
  await userEvent.click(screen.getByRole("button", { name: /more.*German/i }));
  const choices = within(screen.getByRole("group"));
  expect(choices.queryByRole("button", { name: /Classic/ })).toBeNull();
  await userEvent.click(choices.getByRole("button", { name: /Retail/ }));
  await userEvent.click(screen.getByRole("button", { name: /^Grant in/ }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ capabilities: ["text"], game: "retail" });
});

test("gives both games' text, and the team's capabilities once", async () => {
  table([{ ...text("classic"), capability: "record", game: null, teamSlug: "german" }]);
  await userEvent.click(screen.getByRole("button", { name: /more.*German/i }));
  const choices = within(screen.getByRole("group"));
  for (const name of [/Classic/, /Retail/, "edit"]) await userEvent.click(choices.getByRole("button", { name }));
  await userEvent.click(screen.getByRole("button", { name: /^Grant in/ }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(fetchMock.mock.calls.map((call) => JSON.parse(call[1].body))).toMatchObject([
    { capabilities: ["text", "edit"], game: "classic" },
    { capabilities: ["text"], game: "retail" },
  ]);
});
