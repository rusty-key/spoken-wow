// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { Toaster } from "@/components/ui/toast";
import type { ReleaseQueue, WaitingVersion } from "@/lib/releases/sections";

import ReviewQueue from "./ReviewQueue";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));

const version: WaitingVersion = {
  id: "11111111-1111-1111-1111-111111111111",
  team: { id: "t1", slug: "stimmen", name: "Stimmen" },
  lang: "deDE",
  section: "places",
  version: "1.0.3",
  by: "Ana",
  pressedAt: "2026-11-18T10:00:00Z",
  error: null,
  preview: false,
  approving: false,
  notes: null,
  icon: null,
  pending: {
    since: "2026-11-01T10:00:00Z",
    count: 2,
    restored: 0,
    textChanges: 1,
    icon: false,
    people: [{ id: "u1", name: "Ana", count: 2 }],
    changes: [],
  },
};

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  router.refresh.mockReset();
});

const IDLE: ReleaseQueue = { active: null, ahead: {} };

const show = (waiting: WaitingVersion[], queue = IDLE) =>
  render(
    <Toaster>
      <ReviewQueue waiting={waiting} queue={queue} />
    </Toaster>,
  );

test("lists a waiting version with its team, counts and a link to the team's takes in the explorer", () => {
  show([version]);
  expect(screen.getByText("Stimmen")).toBeTruthy();
  expect(screen.getByText("2 lines")).toBeTruthy();
  expect(screen.getByText(/1 text changes/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open in the explorer" }).getAttribute("href")).toBe("/stimmen/deDE/places");
});

test("rejecting needs a reason before it can be sent, and sends it", async () => {
  const user = userEvent.setup();
  show([version]);
  await user.click(screen.getByRole("button", { name: "Reject…" }));
  const reject = screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement;
  expect(reject.disabled).toBe(true);
  await user.type(screen.getByLabelText("Why it is not approved"), "   ");
  expect(reject.disabled).toBe(true);
  await user.type(screen.getByLabelText("Why it is not approved"), "Too quiet");
  expect(reject.disabled).toBe(false);
  await user.click(reject);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(`/api/releases/${version.id}/review`);
  expect(JSON.parse(init.body)).toEqual({ action: "reject", note: "Too quiet" });
});

test("approving sends the approval, and a version being listed cannot be approved again", async () => {
  const user = userEvent.setup();
  show([version, { ...version, id: "22222222-2222-2222-2222-222222222222", approving: true }]);
  const [approve, listing] = screen.getAllByRole("button", { name: /Approve|Being listed/ }) as HTMLButtonElement[];
  expect(listing.disabled).toBe(true);
  await user.click(approve);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: "approve" });
});

test("says when nothing waits", () => {
  show([]);
  expect(screen.getByText("Nothing waiting.")).toBeTruthy();
});

test("asks for a version's lines only when Read and listen opens it", async () => {
  const user = userEvent.setup();
  const line = { file: "z:1", lineId: "z:1", version: 1, at: "2026-11-02T10:00:00Z", byId: "u1", by: "Ana", kind: "new", title: "Elwynn", text: "Hallo" };
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ pending: { ...version.pending, changes: [line] } }), { status: 200 }));
  show([version]);
  expect(fetchMock).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Read and listen" }));
  expect(fetchMock.mock.calls[0][0]).toBe(`/api/releases/${version.id}/review`);
  expect(await screen.findByText("“Hallo”")).toBeTruthy();
});

test("the open review's reason box is the one its label names", async () => {
  const user = userEvent.setup();
  show([version]);
  await user.click(screen.getByRole("button", { name: "Reject…" }));
  await user.click(screen.getByRole("button", { name: "Read and listen" }));
  const dialog = await screen.findByRole("dialog");
  const box = within(dialog).getByLabelText("Why it is not approved");
  expect(dialog.contains(box)).toBe(true);
  expect(document.getElementById(box.getAttribute("aria-describedby") ?? "")?.closest("[role=dialog]")).toBe(dialog);
});

test("plays the version a line was built with, and marks one the team recut since", async () => {
  const user = userEvent.setup();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const line = { file: "z:1", lineId: "z:1", version: 2, current: 3, at: "2026-11-02T10:00:00Z", byId: "u1", by: "Ana", kind: "new", title: "Elwynn", text: "Hallo" };
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ pending: { ...version.pending, changes: [line] } }), { status: 200 }));
  show([version]);
  await user.click(screen.getByRole("button", { name: "Read and listen" }));
  expect(await screen.findByText(/v3 live now/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Play Elwynn" }));
  expect(play).toHaveBeenCalled();
  const src = new URL((document.querySelector("audio") as HTMLAudioElement).src);
  expect(src.pathname).toBe(`/api/releases/${version.id}/take`);
  expect(Object.fromEntries(src.searchParams)).toEqual({ file: "z:1", version: "2" });
  play.mockRestore();
});

const BUSY: ReleaseQueue = {
  active: {
    id: "r1", kind: "release", team: "Viet craft", section: "quests", lang: "frFR", startedAt: "2026-12-26T10:30:00Z",
    progress: { at: 9, of: 9, files: { done: 65000, of: 75431 } },
  },
  ahead: { [version.id]: 2 },
};

test("shows how far the run ahead is, and that an approved version waits its turn", () => {
  show([{ ...version, approving: true }], BUSY);
  expect(screen.getByText("Releasing Viet craft's Quests in French")).toBeTruthy();
  expect(screen.getByText("65,000 of 75,431 files uploaded")).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("98");
  expect((screen.getByRole("button", { name: "Waiting its turn · 2 ahead" }) as HTMLButtonElement).disabled).toBe(true);
});

test("follows the run without rendering the page again until it ends", async () => {
  vi.useFakeTimers();
  const answer = (queue: ReleaseQueue) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(queue), { status: 200 }));
  show([{ ...version, approving: true }], BUSY);
  answer({ ...BUSY, active: { ...BUSY.active!, progress: { at: 9, of: 9, files: { done: 70000, of: 75431 } } } });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(fetchMock.mock.calls[0][0]).toBe("/api/releases/queue");
  expect(screen.getByText("70,000 of 75,431 files uploaded")).toBeTruthy();
  expect(router.refresh).not.toHaveBeenCalled();
  answer({ active: { ...BUSY.active!, id: "r2", kind: "promote", progress: null }, ahead: { [version.id]: 0 } });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(screen.getByRole("button", { name: "Being listed…" })).toBeTruthy();
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

test("says when the checks go unanswered, so old progress is not taken for a stuck run", async () => {
  vi.useFakeTimers();
  fetchMock.mockRejectedValue(new Error("offline"));
  show([version], BUSY);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(screen.getByRole("status").textContent).toContain("may be out of date");
});

test("renders the page again until it has the change, as a refresh can fail", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(IDLE), { status: 200 }));
  show([{ ...version, approving: true }], BUSY);
  // One at a time, so the first answer is on the page before the second check.
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(router.refresh).toHaveBeenCalledTimes(2);
});

test("renders the page again when another site owner approves a version", async () => {
  vi.useFakeTimers();
  show([version], { ...BUSY, ahead: {} });
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(BUSY), { status: 200 }));
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(router.refresh).toHaveBeenCalledTimes(1);
});
