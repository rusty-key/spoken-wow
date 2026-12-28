// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Report, Status } from "@/lib/reports/reports";

import ReportsBadge from "./ReportsBadge";

const report = (id: number, status: Status = "open") =>
  ({ id, status, category: "other", body: `report ${id}`, createdAt: "2026-12-28T10:00:00Z" }) as Report;

let filed: Report[];
let refused: number[];
let answered: { id: number; status: Status }[];

beforeEach(() => {
  refused = [];
  answered = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("/api/reports/line")) return Response.json({ reports: filed });
    const change = JSON.parse(String(init?.body)) as { id: number; status: Status };
    answered.push(change);
    if (refused.includes(change.id)) return Response.json({ error: "no" }, { status: 500 });
    return Response.json({ report: report(change.id, change.status) });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openBadge() {
  const user = userEvent.setup();
  render(<ReportsBadge source="quests" lineId="q:1:accept" count={filed.length} canTriage />);
  await user.click(screen.getByRole("button"));
  await screen.findByText("report 1");
  return user;
}

test("All fixed answers every open report and leaves the others as they were", async () => {
  filed = [...Array.from({ length: 9 }, (_, i) => report(i + 1)), report(10, "minor")];
  const user = await openBadge();

  await user.click(screen.getByRole("button", { name: "All fixed" }));
  await vi.waitFor(() => expect(screen.queryAllByRole("button", { name: "Fixed" })).toHaveLength(0));
  expect(answered).toEqual(Array.from({ length: 9 }, (_, i) => ({ id: i + 1, status: "fixed" })));
  expect(screen.queryByRole("button", { name: "All fixed" })).toBeNull();
});

test("a report that could not be changed stays open, and says so", async () => {
  filed = [report(1), report(2), report(3)];
  refused = [2];
  const user = await openBadge();

  await user.click(screen.getByRole("button", { name: "All fixed" }));
  await screen.findByText("Could not change that report.");
  await vi.waitFor(() => expect(screen.getAllByRole("button", { name: "Fixed" })).toHaveLength(1));
});

test("one open report has no All fixed", async () => {
  filed = [report(1), report(2, "fixed")];
  await openBadge();
  expect(screen.queryByRole("button", { name: "All fixed" })).toBeNull();
});
