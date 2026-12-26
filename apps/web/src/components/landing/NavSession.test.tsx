// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";

import NavSession from "./NavSession";

vi.mock("next/navigation", () => ({ usePathname: () => "/deDE/listen" }));
vi.mock("./useLandingSession", () => ({ useLandingSession: () => ({ session: null, pending: false }) }));
vi.mock("./SiteTextProvider", () => ({ useSiteText: () => ({ nav: { signIn: "Sign in", backstage: "Backstage" } }) }));

afterEach(cleanup);

const signIn = (home?: boolean) => {
  render(
    <LangProvider lang="deDE">
      <NavSession home={home} />
    </LangProvider>,
  );
  return screen.getByRole("link", { name: "Sign in" }).getAttribute("href");
};

test("jumps to the front page's own sign-in panel", () => {
  expect(signIn(true)).toBe("#backstage");
});

test("off the front page, which has no panel, leads to the sign-in page and back", () => {
  expect(signIn()).toBe("/deDE/login?next=%2Flisten");
});
