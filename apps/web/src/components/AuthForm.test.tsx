// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";

import AuthForm from "./AuthForm";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => "/deDE/login" }));
vi.mock("@/lib/auth-client", () => ({
  signIn: { email: async () => ({ error: null }) },
  signUp: { email: async () => ({ error: null }) },
}));

afterEach(() => {
  cleanup();
  push.mockClear();
});

async function signInWith(props: Partial<Parameters<typeof AuthForm>[0]>) {
  render(
    <LangProvider lang="deDE">
      <AuthForm mode="login" {...props} />
    </LangProvider>,
  );
  if (!props.invite) await userEvent.type(screen.getByLabelText("Email"), "ana@example.invalid");
  await userEvent.type(screen.getByLabelText("Password"), "long enough");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(push).toHaveBeenCalled());
  return push.mock.calls[0][0];
}

test("signing in leads back to the page it was asked from, in the page's language", async () => {
  expect(await signInWith({ next: "/listen/offer" })).toBe("/deDE/listen/offer");
});

test("signing in leads home when no page asked, and never off the site", async () => {
  expect(await signInWith({})).toBe("/deDE");
  cleanup();
  push.mockClear();
  expect(await signInWith({ next: "//evil.example" })).toBe("/deDE");
});

test("an invite is answered before any page to return to", async () => {
  expect(await signInWith({ next: "/quests", invite: { email: "ana@example.invalid" } })).toBe("/deDE/invite");
});

test("changing to Register keeps the page to return to", () => {
  render(<AuthForm mode="login" next="/quests" />);
  expect(screen.getByRole("link", { name: "Register" }).getAttribute("href")).toBe("/register?next=%2Fquests");
});
