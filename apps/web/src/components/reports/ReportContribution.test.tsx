// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Report } from "@/lib/reports/reports";

import ReportContribution from "./ReportContribution";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

const report = {
  id: 290,
  source: "quests",
  lineId: "q:4132:complete",
  target: "q:4132:complete",
  category: "wrong_text",
  body: "",
  status: "open",
  userId: null,
  name: null,
  email: null,
  createdAt: "2026-11-29T19:49:00Z",
  resolvedAt: null,
  resolvedBy: null,
  context: null,
  queue: "text",
} as Report;

const answer = {
  locale: "zhCN",
  text: "终于！你真是个了不起的人物，$N。",
  state: {
    kind: "changed",
    wordings: [{ lineId: "q:4132:complete", variant: 0, before: "正义终于得到了伸张!你是个不平凡的$r，$N。" }],
    closest: 0,
  },
  stored: null,
};

const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

test("a fix refused for a lost token offers the same accept without it", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json(answer))
    .mockResolvedValueOnce(Response.json({ error: "The correction has fewer $R.", dropped: ["$R"] }, { status: 409 }));
  const user = userEvent.setup();
  render(<ReportContribution report={report} onFixed={() => {}} />);

  await user.click(await screen.findByRole("button", { name: "Accept" }));
  expect(await screen.findByText("The correction has fewer $R.")).toBeTruthy();
  expect(sent(1)).toMatchObject({ id: 290, lineId: "q:4132:complete", variant: 0 });
  expect(sent(1).drops).toBeUndefined();

  fetchMock.mockResolvedValueOnce(
    Response.json({ report: { ...report, status: "fixed" }, contribution: { id: 290326, status: "accepted" } }),
  );
  await user.click(screen.getByRole("button", { name: "Accept without $R" }));
  expect(sent(2)).toEqual({ id: 290, lineId: "q:4132:complete", variant: 0, drops: ["$R"] });
});

test("a text whose reader is unknown waits for the side it changes", async () => {
  const wordings = ["f", "m"].map((side) => ({ lineId: `q:4132:complete:${side}`, variant: 0, before: `旧${side}` }));
  fetchMock
    .mockResolvedValueOnce(Response.json({ ...answer, state: { ...answer.state, wordings } }))
    .mockResolvedValueOnce(Response.json({ error: "Reload first." }, { status: 409 }));
  const user = userEvent.setup();
  render(<ReportContribution report={report} onFixed={() => {}} />);

  const accept = await screen.findByRole<HTMLButtonElement>("button", { name: "Accept" });
  expect(accept.disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: "旧m" }));
  await user.click(accept);
  expect(sent(1)).toMatchObject({ lineId: "q:4132:complete:m", variant: 0 });
});

test("any other refusal offers nothing", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json(answer))
    .mockResolvedValueOnce(Response.json({ error: "Reload first." }, { status: 409 }));
  const user = userEvent.setup();
  render(<ReportContribution report={report} onFixed={() => {}} />);

  await user.click(await screen.findByRole("button", { name: "Accept" }));
  expect(await screen.findByText("Reload first.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Accept without/ })).toBeNull();
});

test("a text accepted before but since replaced can be added as a new line", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({ ...answer, stored: { id: 90683, status: "accepted" } }))
    .mockResolvedValueOnce(
      Response.json({ report: { ...report, status: "fixed" }, contribution: { id: 90683, status: "accepted" } }),
    );
  const user = userEvent.setup();
  render(<ReportContribution report={report} onFixed={() => {}} />);

  await user.click(await screen.findByRole("button", { name: "Accept as new line" }));
  expect(sent(1)).toEqual({ id: 290, as: "wording" });
  // Accepted from here, so a second press must not be on offer.
  expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
});
