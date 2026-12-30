// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { guardLeaving } from "@/lib/leave-guard";

import { usePendingPush } from "./usePendingPush";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

it("goes nowhere while the page refuses to be left", () => {
  const { result } = renderHook(() => usePendingPush());
  const release = guardLeaving(() => false);
  act(() => result.current.push("/deDE"));
  expect(push).not.toHaveBeenCalled();
  release();
  act(() => result.current.push("/deDE"));
  expect(push).toHaveBeenCalledWith("/deDE");
});
