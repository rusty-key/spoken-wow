// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import { UiTextProvider } from "@/components/UiTextProvider";
import type { Capability, Grant } from "@/lib/permissions";
import { EN } from "@/lib/ui-text/en";

import AudioPage from "./AudioPage";

const viewer = vi.hoisted(() => ({ role: "member", grants: [] as Grant[] }));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { id: "u", role: viewer.role } } }) }));
vi.mock("@/components/GrantsProvider", () => ({ useGrants: () => viewer.grants }));

afterEach(cleanup);

function draw() {
  render(
    <LangProvider lang="enUS">
      <UiTextProvider text={EN}>
        <AudioPage lang="enUS" section="quests">
          {null}
        </AudioPage>
      </UiTextProvider>
    </LangProvider>,
  );
}

it.each([
  ["member", 4],
  ["admin", 6],
])("shows a %s %i tabs: with no grant, barks and stories wait for release", (role, count) => {
  viewer.role = role;
  viewer.grants = [];
  draw();
  expect(screen.getAllByRole("link")).toHaveLength(count);
  for (const each of ["barks", "stories"] as const) {
    expect(screen.queryByRole("link", { name: EN.pages.tabs[each] }) !== null).toBe(role === "admin");
  }
});

it.each<[Capability, boolean]>([
  ["stories", true],
  ["text", false],
  ["admin", false],
])("shows the unreleased Stories tab to a holder of %s: %s", (capability, shown) => {
  viewer.role = "member";
  viewer.grants = [{ lang: "enUS", capability }];
  draw();
  expect(screen.queryByRole("link", { name: EN.pages.tabs.stories }) !== null).toBe(shown);
});
