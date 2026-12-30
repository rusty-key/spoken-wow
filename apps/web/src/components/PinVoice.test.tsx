// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import PinVoice from "./PinVoice";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

test("saves the pin, then reports it", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ pinned: true }));
  const onChange = vi.fn();
  render(<PinVoice voice="orc-male-child" pinned={false} onChange={onChange} />);

  await userEvent.setup().click(screen.getByRole("checkbox"));
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(true));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toContain("/api/voices/orc-male-child/pin");
  expect(init).toMatchObject({ method: "PUT", body: JSON.stringify({ pinned: true }) });
});

test("a refusal is shown and the pin stays as it was", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: "no reference to pin" }, { status: 404 }));
  const onChange = vi.fn();
  render(<PinVoice voice="orc-male-child" pinned={false} onChange={onChange} />);

  await userEvent.setup().click(screen.getByRole("checkbox"));
  expect((await screen.findByRole("alert")).textContent).toBe("no reference to pin");
  expect(onChange).not.toHaveBeenCalled();
});
