/** Sorting reports is open to a voice actor team; regenerating from it is not. */
import { isValidElement } from "react";
import { describe, expect, it, vi } from "vitest";

import SortQueue from "@/components/reports/SortQueue";

const session = { user: { id: "u1", role: "admin" } };
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/grants/store", () => ({ viewerOf: async () => ({ role: "admin", grants: [] }) }));
vi.mock("@/lib/reports/store", () => ({ listReports: async () => [], skippedIds: async () => new Set() }));
vi.mock("@/lib/releases/store", () => ({ latestPackVersions: async () => ({}) }));
const kind = vi.hoisted(() => ({ ai: true }));
vi.mock("@/lib/teams/kind", () => ({
  canHere: async (_: unknown, capability: string) => kind.ai || !["regenerate", "configure"].includes(capability),
}));

import Page from "./page";

async function sortQueueProps(): Promise<{ canRegenerate: boolean }> {
  const tree = await Page({ params: Promise.resolve({ lang: "enUS", section: "places" }) } as never);
  expect(isValidElement(tree) && tree.type).toBe(SortQueue);
  return (tree as { props: { canRegenerate: boolean } }).props;
}

describe("the report sorting page", () => {
  it("offers a site owner regenerating in an AI team", async () => {
    kind.ai = true;
    expect((await sortQueueProps()).canRegenerate).toBe(true);
  });

  it("offers no regenerating in a voice actor team", async () => {
    kind.ai = false;
    expect((await sortQueueProps()).canRegenerate).toBe(false);
  });
});
