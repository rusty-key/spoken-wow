import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BackHeaderView } from "@/components/AdminHeaderView";
import ReviewQueue from "@/components/releases/ReviewQueue";
import type { WaitingVersion } from "@/lib/releases/sections";

const who = vi.hoisted(() => ({ role: "member" as string | null }));
vi.mock("@/lib/session", () => ({
  currentSession: async () => (who.role === null ? null : { user: { id: "u1", role: who.role } }),
}));

// No interface language on the account, so the page reads English.
vi.mock("@/lib/users/ui-language", () => ({ uiLangOf: async () => null }));

const review = vi.hoisted(() => ({ waitingReviews: vi.fn(), liveTeamPacks: vi.fn() }));
vi.mock("@/lib/releases/review", () => review);

const queue = { active: null, ahead: {} };
vi.mock("@/lib/releases/queue", () => ({ releaseQueue: async () => queue }));

import Page from "./page";

const waiting = [{ id: "a" }, { id: "b" }] as WaitingVersion[];

/** Every element in the tree the page returned, depth first. */
function elements(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const props = node.props as { children?: ReactNode };
  return [node, ...elements(props.children)];
}

const propsOf = <P>(tree: ReactNode, type: unknown) => elements(tree).find((el) => el.type === type)?.props as P;

beforeEach(() => {
  review.waitingReviews.mockReset().mockResolvedValue(waiting);
  review.liveTeamPacks.mockReset().mockResolvedValue([]);
});

describe("the team releases page", () => {
  it("is not found for anybody but a site owner", async () => {
    for (const role of [null, "member"]) {
      who.role = role;
      await expect(Page({ params: Promise.resolve({ lang: "enUS" }) })).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    }
    expect(review.waitingReviews).not.toHaveBeenCalled();
  });

  it("lists the waiting versions, and the header counts the same ones", async () => {
    who.role = "admin";
    const tree = await Page({ params: Promise.resolve({ lang: "enUS" }) });
    expect(propsOf<{ waiting: WaitingVersion[] }>(tree, ReviewQueue).waiting).toBe(waiting);
    expect(propsOf<{ pendingReleases: number; tab: string }>(tree, BackHeaderView)).toMatchObject({
      tab: "team-releases",
      pendingReleases: 2,
    });
  });
});
