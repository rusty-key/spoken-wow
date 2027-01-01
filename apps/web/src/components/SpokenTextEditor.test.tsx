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

test("two underscores open the list, and the pick becomes a marker", async () => {
  const user = userEvent.setup();
  render(<Editor text="Hello. Bye." />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());

  await user.type(box(), "__", { initialSelectionStart: 7, initialSelectionEnd: 7 });
  await user.click(await screen.findByRole("option", { name: "dryad" }));
  await waitFor(() => expect(box().value).toBe("Hello. _dryad_ Bye."));
});

test("closing the list keeps the underscores and the caret after them", async () => {
  const user = userEvent.setup();
  render(<Editor text="Hello. " />);

  await user.type(box(), "__");
  await screen.findByRole("option", { name: "dryad" });
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(box()));
  await user.keyboard("x");
  expect(box().value).toBe("Hello. __x");
  expect(screen.queryByRole("option")).toBeNull();
});

test("underscores after a word open nothing", async () => {
  const user = userEvent.setup();
  render(<Editor text="_dryad_ snake" />);
  await screen.findByRole("button", { name: "Change the voice dryad" });
  await user.type(box(), "__");
  expect(screen.queryByRole("option")).toBeNull();
});

test("underscores inside a stage direction open nothing, since a marker there is not read", async () => {
  const user = userEvent.setup();
  render(<Editor text="_dryad_ <She waves. > Bye." />);
  await screen.findByRole("button", { name: "Change the voice dryad" });
  await user.type(box(), "__", { initialSelectionStart: 20, initialSelectionEnd: 20 });
  expect(box().value).toBe("_dryad_ <She waves. __> Bye.");
  expect(screen.queryByRole("option")).toBeNull();
});

test("Enter picks the first voice when the marked one is unknown", async () => {
  const user = userEvent.setup();
  render(<Editor text="_gnoll_ Grr." />);
  (await screen.findByRole("button", { name: "Change the voice gnoll" })).focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("option", { name: "dryad" });
  await user.keyboard("{Enter}");
  await waitFor(() => expect(box().value).toBe("_dryad_ Grr."));
});

test("voices that arrive after the underscores do not open the list", async () => {
  let answer = (_: Response) => {};
  fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
  const user = userEvent.setup();
  render(<Editor text="_dryad_ Hello. " />);
  await user.type(box(), "__");
  answer(Response.json({ voices: ["dryad"] }));
  await screen.findByRole("button", { name: "Change the voice dryad" });
  expect(screen.queryByRole("option")).toBeNull();
});

test("says so when the voices cannot be read", async () => {
  fetchMock.mockImplementation(async () => Response.json({ error: "no" }, { status: 500 }));
  render(<Editor text="_dryad_ Hello." />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded/);
  expect(screen.queryByRole("button")).toBeNull();
});
