// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import { mayLeave } from "@/lib/leave-guard";
import type { StoryDoc } from "@/lib/stories/types";

import type { StoryAnswer } from "./client";
import { StoryEditor } from "./StoryEditor";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
const viewer = vi.hoisted(() => ({ role: "admin" }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/stories" }));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { id: "u", role: viewer.role } } }) }));

const DOC: StoryDoc = {
  title: "Old Hatreds",
  teaser: "They met once.",
  teller: "horde",
  kind: "legend",
  length: "short",
  places: [1413],
  races: ["orc"],
  sources: [],
  parts: [{ title: "One", lines: [{ id: "aaaaaaaa", say: "First." }, { id: "bbbbbbbb", say: "Second." }] }],
};
const STORED: StoryAnswer = { id: "old-hatreds", version: 3, story: DOC, archivedAt: null };

/** What the server answers next, and what it was sent. */
let answers: { status: number; body: unknown }[];
let sent: { method: string; url: string; body: unknown }[];

beforeEach(() => {
  viewer.role = "admin";
  router.replace.mockClear();
  answers = [];
  sent = [];
  window.location.hash = "";
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      // Read beside every story.
      if (url.endsWith("/clips")) return Response.json({ clips: [] });
      sent.push({ method: init.method!, url, body: init.body ? JSON.parse(init.body as string) : undefined });
      const answer = answers.shift()!;
      return Response.json(answer.body, { status: answer.status });
    }),
  );
});
afterEach(cleanup);

function show(initial: StoryAnswer | null) {
  render(
    <LangProvider lang="enUS">
      <StoryEditor initial={initial} zones={[["The Barrens", 1413], ["Durotar", 1411]]} ai={false} />
    </LangProvider>,
  );
  return userEvent.setup();
}

const box = (name: string) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("a stored story", () => {
  it("adds voice text from the line's words, and removes it", async () => {
    const user = show(STORED);
    await user.click(button("Add the voice text of line 1 of part 1"));
    const voice = box("Voice text of line 1 of part 1");
    expect(voice.value).toBe("First.");
    await user.type(voice, " [[sighs]");
    const line = { id: "aaaaaaaa", say: "First.", voiceText: "First. [sighs]" };
    const story = { ...DOC, parts: [{ title: "One", lines: [line, DOC.parts[0].lines[1]] }] };
    answers.push({ status: 200, body: { ...STORED, version: 4, story, wrote: true, warnings: [] } });
    await user.click(button("Save"));
    await waitFor(() => expect(sent[0].body).toMatchObject({ story }));
    await user.click(button("Remove the voice text of line 1 of part 1"));
    expect(screen.queryByRole("textbox", { name: "Voice text of line 1 of part 1" })).toBeNull();
  });

  it("sends the edited lines with their ids and the version they were made from", async () => {
    const user = show(STORED);
    expect(button("Save").disabled).toBe(true);
    await user.type(box("line 1 of part 1"), " Then");
    await user.click(button("Move line 1 of part 1 down"));
    await user.click(button("Add line"));
    await user.type(box("line 3 of part 1"), "Third.");
    await user.selectOptions(screen.getByRole("combobox", { name: "How line 3 of part 1 is told" }), "emote");
    await user.selectOptions(screen.getByRole("combobox", { name: "Zones" }), "Durotar");

    const lines = [{ id: "bbbbbbbb", say: "Second." }, { id: "aaaaaaaa", say: "First. Then" }, { emote: "Third." }];
    const story = { ...DOC, places: [1413, 1411], parts: [{ title: "One", lines }] };
    const back = { ...story, parts: [{ title: "One", lines: [...lines.slice(0, 2), { id: "cccccccc", emote: "Third." }] }] };
    answers.push({ status: 200, body: { ...STORED, version: 4, story: back, warnings: [{ path: "parts[0].lines[0]", message: "the same words are in another story" }] } });
    await user.click(button("Save"));

    expect(sent).toEqual([{ method: "PUT", url: "/api/stories/old-hatreds", body: { story, expectedVersion: 3, note: null } }]);
    expect(await screen.findByText("Saved as version 4")).toBeTruthy();
    expect(screen.getByText("the same words are in another story")).toBeTruthy();
    expect(button("Save").disabled).toBe(true);
    expect(document.getElementById("cccccccc")).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("says what is wrong at the line and sends nothing", async () => {
    const user = show(STORED);
    await user.clear(box("line 2 of part 1"));
    await user.type(box("line 2 of part 1"), "é".repeat(128));
    expect(screen.getByText("256/255")).toBeTruthy();
    await user.click(button("Save"));
    expect(screen.getByText("the line is 256 bytes, and chat takes 255")).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it("shows the server's own refusal at the line", async () => {
    const user = show(STORED);
    await user.type(box("line 1 of part 1"), "!");
    answers.push({ status: 422, body: { error: "the story has 1 problem", problems: [{ path: "parts[0].lines[0].id", message: "aaaaaaaa is used twice" }] } });
    await user.click(button("Save"));
    expect(await screen.findByText("aaaaaaaa is used twice")).toBeTruthy();
  });

  it("keeps the text when somebody saved first, and loads theirs only when asked", async () => {
    const user = show(STORED);
    await user.type(box("line 1 of part 1"), " Mine");
    answers.push({ status: 409, body: { error: "old", currentVersion: 5 } });
    await user.click(button("Save"));
    await screen.findByText(/Somebody saved version 5/);
    expect(box("line 1 of part 1").value).toBe("First. Mine");

    const theirs = { ...DOC, parts: [{ title: "One", lines: [{ id: "aaaaaaaa", say: "Theirs." }] }] };
    answers.push({ status: 200, body: { ...STORED, version: 5, story: theirs } });
    await user.click(button(/load version 5/));
    await waitFor(() => expect(box("line 1 of part 1").value).toBe("Theirs."));
    expect(screen.queryByText(/Somebody saved/)).toBeNull();
  });

  it("holds restore and archive back while there are unsaved changes", async () => {
    const user = show(STORED);
    answers.push({
      status: 200,
      body: { items: [3, 2].map((version) => ({ version, isCurrent: version === 3, origin: "edited", editedByName: "Ann", note: null, createdAt: "2026-12-29T10:00:00Z" })) },
    });
    await user.type(box("Title"), "!");
    expect(button("Archive").disabled).toBe(true);
    await user.click(button("Versions"));
    expect(((await screen.findByRole("button", { name: "Restore version 2" })) as HTMLButtonElement).disabled).toBe(true);
  });

  it("restores a version, and cannot be closed while it does", async () => {
    const user = show(STORED);
    const item = (version: number) => ({ version, isCurrent: version === 3, origin: "edited", editedByName: null, note: null, createdAt: "2026-12-29T10:00:00Z" });
    answers.push({ status: 200, body: { items: [item(3), item(2)] } });
    await user.click(button("Versions"));
    let land!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    await user.click(await screen.findByRole("button", { name: "Restore version 2" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();
    land(Response.json({ ...STORED, version: 2, story: { ...DOC, title: "Older" } }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(box("Title").value).toBe("Older");
    expect(screen.queryByText(/Saved as/)).toBeNull();
  });

  it("stays locked from archiving until the archived story is loaded", async () => {
    const user = show(STORED);
    answers.push({ status: 200, body: {} });
    let land!: (response: Response) => void;
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(real).mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    await user.click(button("Archive"));
    await waitFor(() => expect(land).toBeDefined());
    expect(box("Title").matches(":disabled")).toBe(true);
    land(Response.json({ ...STORED, archivedAt: "2026-12-29T10:00:00Z" }));
    expect(await screen.findByText(/This story is archived/)).toBeTruthy();
  });

  it("asks before the language switch or signing out leaves unsaved changes", async () => {
    const user = show(STORED);
    vi.mocked(window.confirm).mockReturnValue(false);
    expect(mayLeave()).toBe(true);
    await user.type(box("Title"), "!");
    expect(mayLeave()).toBe(false);
    cleanup();
    expect(mayLeave()).toBe(true);
  });

  it("asks before a written line goes", async () => {
    const user = show(STORED);
    vi.mocked(window.confirm).mockReturnValue(false);
    await user.click(button("Remove line 1 of part 1"));
    expect(box("line 1 of part 1").value).toBe("First.");
  });

  it("asks before a link leaves unsaved changes behind", async () => {
    const user = show(STORED);
    const follow = () => {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      screen.getByRole("link", { name: "All stories" }).dispatchEvent(click);
      return click.defaultPrevented;
    };
    vi.mocked(window.confirm).mockReturnValue(false);
    window.addEventListener("click", (event) => event.preventDefault(), { once: true });
    follow();
    expect(window.confirm).not.toHaveBeenCalled();
    await user.type(box("Title"), "!");
    expect(follow()).toBe(true);
    expect(window.confirm).toHaveBeenCalledOnce();
  });

  it("cannot be edited while archived", () => {
    show({ ...STORED, archivedAt: "2026-12-29T10:00:00Z" });
    expect(box("Title").matches(":disabled")).toBe(true);
    expect(button("Unarchive")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("scrolls to the line its address names", () => {
    window.location.hash = "#bbbbbbbb";
    show(STORED);
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([document.getElementById("bbbbbbbb")]);
  });
});

describe("a new story", () => {
  it("takes its id from the title until one is typed, and moves to its address once saved", async () => {
    const user = show(null);
    await user.type(box("Title"), "Mankrik's Wife");
    expect(box("Id").value).toBe("mankriks-wife");
    await user.type(box("Teaser"), "She fought.");
    await user.type(box("Title of part 1"), "One");
    await user.click(box("line 1 of part 1"));
    await user.paste("She was\nhere.");
    answers.push({ status: 409, body: { error: "x", currentVersion: 1 } });
    await user.click(button("Save"));
    expect(await screen.findByText(/with the id mankriks-wife exists already/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /load version/ })).toBeNull();

    await user.clear(box("Id"));
    await user.type(box("Id"), "the-wife");
    answers.push({ status: 201, body: { ...STORED, id: "the-wife", version: 1, warnings: [{ path: "parts[0].lines[0]", message: "said elsewhere" }] } });
    await user.click(button("Save"));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/stories/the-wife"));
    expect(box("Title").matches(":disabled")).toBe(true);
    expect(sent[1]).toMatchObject({
      url: "/api/stories/the-wife",
      body: { expectedVersion: null, story: { parts: [{ title: "One", lines: [{ say: "She was here." }] }] } },
    });
    cleanup();
    show({ ...STORED, id: "the-wife", version: 1 });
    expect(screen.getByText("said elsewhere")).toBeTruthy();
    expect(screen.getByText("Saved as version 1")).toBeTruthy();
  });

  it("refuses an id the site cannot use", async () => {
    const user = show(null);
    await user.type(box("Id"), "tellers");
    await user.click(button("Save"));
    expect(screen.getByText(/lowercase words joined by dashes/)).toBeTruthy();
    expect(sent).toEqual([]);
  });
});
