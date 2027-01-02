// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { Toaster, useToast } from "./toast";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Raise() {
  const toast = useToast();
  return (
    <>
      <button type="button" onClick={() => toast({ tone: "info", title: "Passing" })}>
        passing
      </button>
      <button type="button" onClick={() => toast({ tone: "info", title: "Sticky", sticky: true })}>
        sticky
      </button>
    </>
  );
}

test("a sticky toast stays until closed, while a plain one goes", () => {
  vi.useFakeTimers();
  render(
    <Toaster>
      <Raise />
    </Toaster>,
  );
  fireEvent.click(screen.getByRole("button", { name: "passing" }));
  fireEvent.click(screen.getByRole("button", { name: "sticky" }));
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.queryByText("Passing")).toBeNull();
  expect(screen.getByText("Sticky")).toBeTruthy();

  fireEvent.mouseEnter(screen.getByText("Sticky"));
  fireEvent.mouseLeave(screen.getByText("Sticky"));
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText("Sticky")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByText("Sticky")).toBeNull();
});

test("newer toasts push out passing ones, never a sticky one", () => {
  render(
    <Toaster>
      <Raise />
    </Toaster>,
  );
  for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole("button", { name: "sticky" }));
  for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole("button", { name: "passing" }));
  expect(screen.getAllByText("Sticky")).toHaveLength(4);
  expect(screen.getAllByText("Passing")).toHaveLength(3);
});
