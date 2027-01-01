// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "./LangProvider";
import SpokenTextEditor from "./SpokenTextEditor";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ voices: ["dryad", "goblin-male-zany", "narrator-male"] }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Editor({ text }: { text: string }) {
  const [value, setValue] = useState(text);
  return (
    <LangProvider lang="enUS">
      <label htmlFor="spoken">Spoken text</label>
      <SpokenTextEditor id="spoken" value={value} onChange={setValue} />
    </LangProvider>
  );
}

const box = () => screen.getByRole("textbox", { name: "Spoken text" }) as HTMLTextAreaElement;

test("picking a voice replaces only the marker that was clicked", async () => {
  const user = userEvent.setup();
  render(<Editor text={"_dryad_ Hello. _narrator-male_ She waves. _dryad_ Bye."} />);

  await user.click((await screen.findAllByRole("button", { name: "Change the voice dryad" }))[1]);
  await user.click(await screen.findByRole("option", { name: "goblin-male-zany" }));

  await waitFor(() =>
    expect(box().value).toBe("_dryad_ Hello. _narrator-male_ She waves. _goblin-male-zany_ Bye."),
  );
  expect(document.activeElement).toBe(box());
});

test("the keyboard opens a marker's list", async () => {
  const user = userEvent.setup();
  render(<Editor text="_dryad_ Hello." />);

  (await screen.findByRole("button", { name: "Change the voice dryad" })).focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("option", { name: "narrator-male" })).toBeTruthy();
});

test("says which marked voice the team does not have", async () => {
  render(<Editor text="_dryad_ Hello. _gnoll_ Grr." />);
  expect(await screen.findByText(/^gnoll is not one of your team's voices/)).toBeTruthy();
  expect(screen.queryByText(/^dryad is not/)).toBeNull();
});

test("a text with no marker asks for no voices", () => {
  render(<Editor text="Hello, <The note says _dryad_ on it.>" />);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("says so when the voices cannot be read", async () => {
  fetchMock.mockImplementation(async () => Response.json({ error: "no" }, { status: 500 }));
  render(<Editor text="_dryad_ Hello." />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded/);
  expect(screen.queryByRole("button")).toBeNull();
});
