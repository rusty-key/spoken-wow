// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { zipSync } from "fflate";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import OfferVoice from "./OfferVoice";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const VOICES = ["narrator", "orc-male-shady"];
const sent: { url: string; body: FormData }[] = [];
let answer: (voice: string) => Response;

beforeEach(() => {
  sent.length = 0;
  answer = () => Response.json({ ok: true }, { status: 201 });
  vi.stubGlobal("fetch", async (url: string, init: { body: FormData }) => {
    sent.push({ url, body: init.body });
    return answer(String(init.body.get("voice")));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const offer = () => render(<OfferVoice lang="deDE" voices={VOICES} signedIn />);
const mp3 = (name = "take 3.mp3") => new File(["mp3"], name, { type: "audio/mpeg" });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const agree = () => userEvent.click(screen.getByRole("checkbox"));
const field = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;

async function chooseZip(files: Record<string, string>) {
  await userEvent.click(button("Several voices"));
  const data = zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, new TextEncoder().encode(text)])));
  fireEvent.change(field("Zip file"), { target: { files: [new File([new Uint8Array(data)], "voices.zip")] } });
}

test("asks a visitor to sign in first", () => {
  render(<OfferVoice lang="enUS" voices={VOICES} signedIn={false} />);
  expect(screen.getByRole("link", { name: "Sign in to send a voice" }).getAttribute("href")).toBe("/login?next=/listen/offer");
  expect(screen.queryByLabelText("Voice")).toBeNull();
});

test("sends one file, whatever its name, for the voice chosen, once its rights are confirmed", async () => {
  offer();
  await userEvent.selectOptions(field("Voice"), "orc-male-shady");
  await userEvent.upload(field("Sample (MP3)"), mp3());
  await userEvent.type(field(/share link/), "https://elevenlabs.io/x");
  expect(button("Send").disabled).toBe(true);
  await agree();
  await userEvent.click(button("Send"));
  expect(await screen.findByText("Sent. Thank you!")).toBeTruthy();
  expect(screen.getByRole("listitem").textContent).toBe("orc-male-shady");
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe("/api/voices/offers?lang=deDE");
  expect(Object.fromEntries([...sent[0].body].filter(([name]) => name !== "audio"))).toEqual({
    voice: "orc-male-shady",
    link: "https://elevenlabs.io/x",
    prompt: "",
    original: "yes",
  });
});

test("starts the next voice from an empty form, its rights not yet confirmed", async () => {
  offer();
  await userEvent.selectOptions(field("Voice"), "narrator");
  await userEvent.upload(field("Sample (MP3)"), mp3());
  await agree();
  await userEvent.click(button("Send"));
  const another = await screen.findByRole("button", { name: "Send another voice" });
  expect(document.activeElement).toBe(another);
  await userEvent.click(another);
  expect(field("Voice").value).toBe("");
  await userEvent.selectOptions(field("Voice"), "orc-male-shady");
  expect(field("Sample (MP3)").files).toHaveLength(0);
  await userEvent.upload(field("Sample (MP3)"), mp3());
  expect(button("Send").disabled).toBe(true);
});

test("keeps a link that is not ElevenLabs' on the page", async () => {
  offer();
  await userEvent.selectOptions(field("Voice"), "narrator");
  await userEvent.upload(field("Sample (MP3)"), mp3());
  await userEvent.type(field(/share link/), "my voice");
  await agree();
  await userEvent.click(button("Send"));
  expect(await screen.findByText("This is not an ElevenLabs share link.")).toBeTruthy();
  expect(sent).toHaveLength(0);
});

test("lists a zip's voices and what it leaves out, and retries only what failed", async () => {
  offer();
  await chooseZip({ "a/narrator.mp3": "one", "a/orc-male-shady.mp3": "two", "a/orc-mail.mp3": "three", "__MACOSX/a/._narrator.mp3": "x" });
  expect(await screen.findByText("a/orc-mail.mp3")).toBeTruthy();
  expect(screen.queryByText(/__MACOSX/)).toBeNull();
  await agree();

  answer = (voice) => (voice === "narrator" ? Response.json({ error: "The file is broken." }, { status: 422 }) : Response.json({ ok: true }));
  await userEvent.click(button("Send"));
  expect(await screen.findByText("The file is broken.")).toBeTruthy();
  await waitFor(() => expect(sent.map(({ body }) => body.get("voice"))).toEqual(["narrator", "orc-male-shady"]));

  answer = () => Response.json({ ok: true });
  await waitFor(() => expect(button("Send").disabled).toBe(false));
  await userEvent.click(button("Send"));
  expect(await screen.findByText("Sent. Thank you!")).toBeTruthy();
  expect(screen.getByText("narrator")).toBeTruthy();
  expect(screen.getByText("orc-male-shady")).toBeTruthy();
  expect(sent.slice(2).map(({ body }) => body.get("voice"))).toEqual(["narrator"]);
});

test("says so when the file is no zip", async () => {
  offer();
  await userEvent.click(button("Several voices"));
  fireEvent.change(field("Zip file"), { target: { files: [new File(["x".repeat(50)], "voices.zip")] } });
  expect(await screen.findByText("This file could not be read as a zip.")).toBeTruthy();
});

test("copies the names a zip's files must have", async () => {
  offer();
  await userEvent.click(button("Several voices"));
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await userEvent.click(button("Copy voice names"));
  expect(writeText).toHaveBeenCalledWith("narrator\norc-male-shady");
});
