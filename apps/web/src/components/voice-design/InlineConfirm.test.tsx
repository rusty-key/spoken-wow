// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";

import { LangProvider } from "@/components/LangProvider";

import { recovery } from "./ErrorText";
import InlineConfirm from "./InlineConfirm";

afterEach(cleanup);

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <LangProvider lang="enUS">
      <InlineConfirm
        question="Delete 2 older voices?"
        label="Delete"
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={() => setOpen(false)}
        trigger={
          <button type="button" onClick={() => setOpen(true)}>
            Delete older voices
          </button>
        }
      />
    </LangProvider>
  );
}

test("moves focus to the answer, and back to the button after a cancel or Escape", async () => {
  render(<Harness />);
  await userEvent.click(screen.getByRole("button", { name: "Delete older voices" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete" }));
  expect(screen.getByRole("group", { name: "Delete 2 older voices?" })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete older voices" }));

  await userEvent.click(screen.getByRole("button", { name: "Delete older voices" }));
  await userEvent.keyboard("{Escape}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete older voices" }));
});

test("says what to do about the provider errors volunteers meet most, and nothing about the rest", () => {
  const t = { errorVoiceSlots: "slots", errorCredits: "credits", errorBusy: "busy" };
  expect(recovery('Voice Design failed: 400 {"detail":{"status":"voice_limit_reached"}}', t)).toBe("slots");
  expect(recovery("ElevenLabs: quota_exceeded", t)).toBe("credits");
  expect(recovery("Gemini revision failed: 429 RESOURCE_EXHAUSTED", t)).toBe("busy");
  expect(recovery("Voice Design failed: 400 preview text too short", t)).toBeNull();
});
