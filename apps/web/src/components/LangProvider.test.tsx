// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { LangProvider, usePlace } from "./LangProvider";

const address = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => address.path }));

afterEach(cleanup);

function Shown() {
  const { lang, team } = usePlace();
  return <p>{`${lang}:${team ?? "core"}`}</p>;
}

const shown = (path: string, lang: "enUS" | "deDE") => {
  address.path = path;
  render(
    <LangProvider lang={lang}>
      <Shown />
    </LangProvider>,
  );
  return screen.getByRole("paragraph").textContent;
};

test("the team comes from the address, which a client navigation changes without the layout", () => {
  expect(shown("/test-9e94d21e/enUS/quests", "enUS")).toBe("enUS:test-9e94d21e");
  cleanup();
  expect(shown("/quests", "enUS")).toBe("enUS:core");
  cleanup();
  expect(shown("/deDE/npcs", "deDE")).toBe("deDE:core");
  cleanup();
  expect(shown("/worker-b-505a616a/deDE", "deDE")).toBe("deDE:worker-b-505a616a");
});
