// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";

import UserMenu from "./UserMenu";

const address = vi.hoisted(() => ({ path: "/enUS/quests" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => address.path,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "owner", email: "owner@example.invalid", role: "admin" } }, isPending: false }),
  signOut: async () => {},
}));

const teams = [
  { slug: "core", name: "Core", core: true, kind: "ai" },
  { slug: "voice-actors", name: "Voice actors", core: false, kind: "va" },
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/languages"
        ? Response.json({ languages: [{ code: "enUS", name: "English", enabled: true, teams }] })
        : Response.json({ grants: [] }),
    ),
  );
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(cleanup);

async function menuLinks(path: string): Promise<string[]> {
  address.path = path;
  render(
    <LangProvider lang="enUS">
      <UserMenu />
    </LangProvider>,
  );
  // The kind arrives with the languages, which the switcher shows once they are in.
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith("/api/languages"));
  await waitFor(() => expect(screen.getAllByRole("combobox").length).toBeGreaterThan(0));
  await userEvent.setup().click(screen.getAllByRole("button", { name: "Profile" })[0]);
  return screen.getAllByRole("link").map((link) => link.textContent ?? "");
}

test("a site owner in an AI team is offered its AI pages", async () => {
  const links = await menuLinks("/enUS/quests");
  expect(links).toEqual(expect.arrayContaining(["Voices", "Pronunciation", "NPCs"]));
});

test("a site owner in a voice actor team is offered no AI page", async () => {
  const links = await menuLinks("/voice-actors/enUS/quests");
  expect(links).not.toContain("Voices");
  expect(links).not.toContain("Pronunciation");
  expect(links).not.toContain("NPCs");
  expect(links).toContain("Reports");
});
