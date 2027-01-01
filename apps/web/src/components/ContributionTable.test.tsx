// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import ContributionTable, { type ContributionRow } from "./ContributionTable";
import { LangProvider } from "./LangProvider";

vi.mock("next/navigation", async (actual) => ({
  ...(await actual<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/contributions/quests",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

const ENGLISH = "This, $n, is where I hope you will come in.";

function row(current: string | string[] | null, over: Partial<ContributionRow> = {}): ContributionRow {
  const wordings = current === null ? [] : [current].flat();
  return {
    id: 7,
    source: "quests",
    key: "g:x",
    locale: "koKR",
    count: 2,
    text: "바로 $N 그대가 도와 줬으면 하는 거요.",
    status: "new",
    createdAt: "2026-12-28T06:34:00Z",
    body: null,
    clients: [],
    pack: null,
    npc: null,
    quest: null,
    book: null,
    place: null,
    hasLine: false,
    hasSpeaker: true,
    english: ENGLISH,
    pickable: false,
    picked: { lineId: "g:y", line: { lineId: "g:y", english: ENGLISH, current: current === null ? null : wordings.join("\n"), wordings, stamp: null } },
    check: { verdict: "look", findings: [] },
    waiting: null,
    rejectReason: null,
    ...over,
  };
}

function show(shown: ContributionRow) {
  return render(
    <LangProvider lang="koKR">
      <ContributionTable
        initial={[shown]}
        matching={[{ id: 7, status: "new", bulk: false, verdict: shown.check.verdict, count: 2 }]}
        page={1}
        pages={1}
        status="new"
        bucket="ready"
        bucketCounts={{ ready: 1, blocked: 0 }}
        waitingSummary={[]}
        client={"all"}
        game="classic"
        build={undefined}
        builds={[]}
        source="quests"
        stage={[]}
        minSent={undefined}
        sort={{ column: "count", direction: "desc" }}
        q=""
        searchIn="any"
        existing={{}}
        books={[]}
        roster={{ races: [], flavors: [], voices: [], assignments: [] }}
        canAnswerNpc={false}
        show="all"
        shownCounts={null}
      />
    </LangProvider>,
  );
}

const marks = (container: HTMLElement) => [...container.querySelectorAll("mark")].map((mark) => mark.textContent);
const CURRENT = "바로 $n 그대가 도와 줬으면 하는 거요, 친구.";

test("a replaced translation is marked against the one sent, above the English", () => {
  const { container } = show(row(CURRENT));
  expect(marks(container)).toEqual(["거요, 친구.", "거요."]);
  expect([...container.querySelectorAll(".bs-token")].map((token) => token.textContent)).toEqual(["$n", "$n", "$N"]);
  const before = screen.getByText("Current translation");
  const english = screen.getByText("English, picked by hand");
  expect(before.compareDocumentPosition(english) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("a first translation has nothing to mark", () => {
  const { container } = show(row(null));
  expect(marks(container)).toEqual([]);
  expect(screen.queryByText("Current translation")).toBeNull();
});

test("the marks follow the reviewer's edit", async () => {
  const { container } = show(row(CURRENT));
  await userEvent.click(screen.getByRole("button", { name: "Edit text" }));
  const box = screen.getByRole("textbox", { name: /edit/i });
  await userEvent.clear(box);
  await userEvent.click(box);
  await userEvent.paste(CURRENT);
  expect(marks(container)).toEqual([]);
});

test("a suggested fix keeps its own marks, and the translation is set against the fixed text", () => {
  const fix = { removed: "$R", added: "$N", text: "바로 $N 그대가 도와 줬으면 하는 거요." };
  const { container } = show(row(CURRENT, { text: "바로 $R 그대가 도와 줬으면 하는 거요.", check: { verdict: "fix", findings: [], fix } }));
  expect(marks(container)).toEqual(["거요, 친구."]);
  expect(container.querySelector(".bs-token-bad")?.textContent).toBe("$R");
});

test("a translation split by gender is marked on the side nearest the sent text, the other left plain", () => {
  const { container } = show(row(["어서 오시오, 형제.", "어서 오시오, 자매."], { text: "어서 오시오, 나의 자매." }));
  expect(marks(container)).toEqual(["나의"]);
  expect(screen.getByText("어서 오시오, 형제.")).toBeTruthy();
});

test("a Chinese translation is shown without marks", () => {
  const { container } = show(row("我们必须摧毁它，朋友。", { locale: "zhCN", text: "我们必须摧毁它。" }));
  expect(marks(container)).toEqual([]);
  expect(screen.getByText("我们必须摧毁它，朋友。")).toBeTruthy();
  expect(screen.getByText("我们必须摧毁它。")).toBeTruthy();
});
