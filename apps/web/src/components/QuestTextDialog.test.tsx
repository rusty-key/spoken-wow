// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "./LangProvider";
import QuestTextDialog from "./QuestTextDialog";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

const version = (n: number, text: string, isCurrent = false) => ({
  lineId: "q:1:complete",
  version: n,
  isCurrent,
  origin: "edited",
  text,
  note: null,
  createdAt: "2026-12-18T00:00:00Z",
});
const history = [version(2, "Gut gemacht, $N.", true), version(1, "Gut gemacht.")];

function open(line = {}) {
  const handlers = { onSaved: vi.fn(), onCancel: vi.fn() };
  render(
    <LangProvider lang="deDE">
      <QuestTextDialog
        line={{ lineId: "q:1:complete", npcName: "Grunt", playerGender: null, override: null, ...line }}
        {...handlers}
      />
    </LangProvider>,
  );
  return handlers;
}

const box = () => screen.findByRole("textbox", { name: /Original text/ });
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

test("saves the original against the version it was read at", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({ versions: history }))
    .mockResolvedValueOnce(Response.json({ version: { lines: ["q:1:complete"] } }));
  const user = userEvent.setup();
  const { onSaved } = open();

  const draft = await box();
  expect(draft).toHaveProperty("value", "Gut gemacht, $N.");
  expect(save().disabled).toBe(true);
  await user.type(draft, " Danke.");
  await user.click(save());

  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(["q:1:complete"]));
  const [url, init] = fetchMock.mock.calls[1];
  expect(new URL(url, "http://site").pathname).toBe("/api/quests/lines/text");
  expect(new URL(url, "http://site").searchParams.get("lang")).toBe("deDE");
  expect(init.method).toBe("PUT");
  expect(JSON.parse(init.body)).toEqual({
    lineId: "q:1:complete",
    variant: 0,
    text: "Gut gemacht, $N. Danke.",
    note: null,
    expectedVersion: 2,
  });
});

test("a refused save says why and keeps the draft", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({ versions: history }))
    .mockResolvedValueOnce(Response.json({ error: "this line moved to v3" }, { status: 409 }));
  const user = userEvent.setup();
  const { onSaved } = open();

  await user.type(await box(), " Danke.");
  await user.click(save());

  expect((await screen.findByRole("alert")).textContent).toBe("this line moved to v3");
  expect(await box()).toHaveProperty("value", "Gut gemacht, $N. Danke.");
  expect(onSaved).not.toHaveBeenCalled();
});

// Without the version it was read at, a save would overwrite somebody else's edit unseen.
test.each([
  ["the history does not load", () => Response.json({ error: "down" }, { status: 500 })],
  ["the line has no live text any more", () => Response.json({ versions: [version(1, "Alt.")] })],
])("offers no box to save from when %s", async (_why, answer) => {
  fetchMock.mockResolvedValueOnce(answer());
  open();
  expect(await screen.findByRole("alert")).not.toBeNull();
  expect(screen.queryByRole("textbox", { name: /Original text/ })).toBeNull();
  expect(save().disabled).toBe(true);
});

test("puts an earlier version back", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({ versions: history }))
    .mockResolvedValueOnce(Response.json({ version: version(1, "Gut gemacht.", true) }));
  const user = userEvent.setup();
  const { onSaved } = open();

  await box();
  await user.click(screen.getByText("2 versions"));
  await user.click(screen.getByRole("button", { name: "Make this the live text: v1" }));

  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(["q:1:complete"]));
  expect(fetchMock.mock.calls[1][1].method).toBe("POST");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ lineId: "q:1:complete", variant: 0, version: 1 });
});

test("puts back the one line a split by gender replaced", async () => {
  const side = "q:1:complete:f";
  fetchMock
    .mockResolvedValueOnce(
      Response.json({ versions: [{ ...version(1, "Gut, $gHeld:Heldin;.", true), lineId: side }, version(1, "Gut gemacht.")] }),
    )
    .mockResolvedValueOnce(Response.json({ version: version(1, "Gut gemacht.", true) }));
  const user = userEvent.setup();
  const { onSaved } = open({ lineId: side, playerGender: "f" });

  await box();
  await user.click(screen.getByText("2 versions"));
  await user.click(screen.getByRole("button", { name: "Make this the live text: v1 (one line for every player)" }));

  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(["q:1:complete"]));
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ lineId: "q:1:complete", variant: 0, version: 1 });
});

test("says when the team's override is what is spoken", async () => {
  fetchMock.mockImplementation(async () => Response.json({ versions: history }));
  open({ override: "Gut gemacht, Freund." });
  await box();
  expect(screen.queryByText(/Your team has an override/)).not.toBeNull();
  cleanup();
  open();
  await box();
  expect(screen.queryByText(/Your team has an override/)).toBeNull();
});
