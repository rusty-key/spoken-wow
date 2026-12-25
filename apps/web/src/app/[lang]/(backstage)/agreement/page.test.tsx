import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import AgreementForm from "@/components/AgreementForm";
import Link from "@/components/LocaleLink";

const visitor = vi.hoisted(() => ({ session: null as null | { user: object } }));

vi.mock("@/lib/session", () => ({ currentSession: async () => visitor.session }));
vi.mock("@/lib/agreement/store", () => ({
  creator: () => ({}),
  offerSha256: () => "0",
  agreementOf: async () => ({ standing: null, latest: null }),
}));
vi.mock("@/lib/lang-server", () => ({ pageLang: async () => "deDE", pagePlace: async () => ({ lang: "deDE", team: "actors" }) }));

const { default: Page } = await import("./page");

beforeEach(() => {
  visitor.session = null;
});

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean) ?? null;
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  return node.type === type ? (node as ReactElement<Record<string, unknown>>) : find(node.props.children, type);
}

const page = (next: string) => Page({ params: Promise.resolve({ lang: "deDE" }), searchParams: Promise.resolve({ next }) });

test("signing in to accept keeps the page the actor came from", async () => {
  const link = find(await page("/actors/deDE/quests?q=wolf"), Link)!;
  const back = new URL(String(link.props.href), "http://x").searchParams.get("next")!;
  expect(new URL(back, "http://x").searchParams.get("next")).toBe("/quests?q=wolf");
});

test("accepting leads back to that page at its team, and never off the site", async () => {
  visitor.session = { user: { id: "u", name: "Ana", email: "ana@example.invalid" } };
  expect(find(await page("/actors/deDE/quests?q=wolf"), AgreementForm)!.props.next).toBe("/actors/deDE/quests?q=wolf");
  expect(find(await page("/\\evil.example"), AgreementForm)!.props.next).toBeNull();
});
