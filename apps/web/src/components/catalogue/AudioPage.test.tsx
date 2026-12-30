// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import { UiTextProvider } from "@/components/UiTextProvider";
import { EN } from "@/lib/ui-text/en";

import AudioPage from "./AudioPage";

const viewer = vi.hoisted(() => ({ role: "member" }));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { id: "u", role: viewer.role } } }) }));

afterEach(cleanup);

it.each([
  ["member", 4],
  ["admin", 6],
])("shows a %s %i tabs: barks and stories are a site admin's alone until released", (role, count) => {
  viewer.role = role;
  render(
    <LangProvider lang="enUS">
      <UiTextProvider text={EN}>
        <AudioPage lang="enUS" section="quests">
          {null}
        </AudioPage>
      </UiTextProvider>
    </LangProvider>,
  );
  expect(screen.getAllByRole("link")).toHaveLength(count);
  for (const each of ["barks", "stories"] as const) {
    expect(screen.queryByRole("link", { name: EN.pages.tabs[each] }) !== null).toBe(role === "admin");
  }
});
