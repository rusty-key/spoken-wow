// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import UploadBroadcastCache from "./UploadBroadcastCache";

vi.mock("@/components/useSignInHref", () => ({ useSignInHref: () => "/login" }));

const PORTUGUESE = [
  "A Catedral da Luz na Praça da Catedral é o lar dos sacerdotes de Ventobravo.",
  "Você pode encontrar a Casa de Leilões no Distrito Comercial, perto do banco.",
  "Fale com o estalajadeiro se você precisa de um lugar para descansar.",
];
const ENGLISH = [
  "I would suggest looking in the Cathedral of Light in Cathedral Square.",
  "The auction house is right next to the bank, in the Trade District.",
  "You should speak with the innkeeper if you need a place to rest.",
  "The guards will show you the way to the harbor if you ask them.",
];

/** A DBCache.bin holding these texts, laid out as lib/broadcast/cache.ts reads it. */
function cacheFile(name: string, firstId: number, texts: string[], build = 70291): File {
  const rows = texts.map((text) => Buffer.concat([Buffer.from(text), Buffer.from([0, 0])]));
  const header = Buffer.alloc(44);
  header.write("XFTH", 0);
  header.writeUInt32LE(build, 8);
  const records = rows.map((row, i) => {
    const head = Buffer.alloc(32);
    head.write("XFTH", 0);
    head.writeUInt32LE(0x021826bb, 16);
    head.writeUInt32LE(firstId + i, 20);
    head.writeUInt32LE(row.length, 24);
    head.writeUInt32LE(1, 28);
    return Buffer.concat([head, row]);
  });
  const bytes = Uint8Array.from(Buffer.concat([header, ...records]));
  const file = new File([bytes], name);
  // jsdom's File has no arrayBuffer().
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  return file;
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ texts: 3, added: 3, changed: 0 }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

async function pick(...files: File[]) {
  const { container } = render(<UploadBroadcastCache signedIn reader="enUS" />);
  await userEvent.upload(container.querySelector<HTMLInputElement>("input[type=file]")!, files);
  return screen.findByRole("button", { name: /Send|Choose the game's language/ }) as Promise<HTMLButtonElement>;
}
const language = () => screen.getByLabelText<HTMLSelectElement>("Game language");

test("the language is filled in from the files, and follows the next ones", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, PORTUGUESE));
  expect(language().value).toBe("ptBR");
  expect(screen.queryByRole("alert")).toBeNull();

  await userEvent.upload(document.querySelector<HTMLInputElement>("input[type=file]")!, cacheFile("DBCache.bin", 1, ENGLISH));
  await waitFor(() => expect(language().value).toBe("enUS"));
  await userEvent.click(send);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ lang: "enUS" });
});

test("a language the player picked is kept when other files are chosen", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, PORTUGUESE));
  await userEvent.selectOptions(language(), "deDE");
  await userEvent.upload(document.querySelector<HTMLInputElement>("input[type=file]")!, cacheFile("DBCache.bin1.tmp", 1, ENGLISH));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("DBCache.bin1.tmp (English)"));
  expect(language().value).toBe("deDE");
  expect(send.disabled).toBe(true);
});

test("the language is left to the player when the files are in several", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, ENGLISH), cacheFile("DBCache.bin1.tmp", 20, PORTUGUESE));
  expect(language().value).toBe("");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(send.disabled).toBe(true);
});

test("nothing is sent until the player names a language the files leave open", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, PORTUGUESE.slice(0, 2)));
  expect(language().value).toBe("");
  expect(send.disabled).toBe(true);

  await userEvent.selectOptions(language(), "ptBR");
  expect(send.disabled).toBe(false);
  await userEvent.click(send);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ lang: "ptBR", build: 70291 });
});

test("a file in another language is named, and holds back the send until the language is right", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, PORTUGUESE));
  await userEvent.selectOptions(language(), "enUS");
  expect(screen.getByRole("alert").textContent).toContain("DBCache.bin (Portuguese)");
  expect(send.disabled).toBe(true);

  await userEvent.selectOptions(language(), "ptBR");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(send.disabled).toBe(false);
});

test("one file in another language is caught among files that outnumber it", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, ENGLISH), cacheFile("DBCache.bin1.tmp", 20, PORTUGUESE));
  await userEvent.selectOptions(language(), "enUS");
  expect(screen.getByRole("alert").textContent).toContain("DBCache.bin1.tmp (Portuguese)");
  expect(screen.getByRole("alert").textContent).not.toContain("DBCache.bin (");
  expect(send.disabled).toBe(true);
});

test("a file with too little text to be sure of is asked about, and can be sent anyway", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, PORTUGUESE.slice(0, 1)));
  await userEvent.selectOptions(language(), "enUS");
  expect(screen.getByRole("alert").textContent).toContain("DBCache.bin (Portuguese)");
  expect(screen.getByRole("alert").textContent).toContain("Is English right?");
  expect(send.textContent).toBe("Send anyway");

  await userEvent.click(send);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ lang: "enUS" });
});

test("a doubtful file does not let a plainly wrong one through", async () => {
  const send = await pick(cacheFile("DBCache.bin", 1, PORTUGUESE), cacheFile("DBCache.bin1.tmp", 20, PORTUGUESE.slice(0, 1)));
  await userEvent.selectOptions(language(), "enUS");
  expect(send.disabled).toBe(true);
});

test("files too short to be sure of alone are held back when the server would refuse them together", async () => {
  const send = await pick(
    cacheFile("DBCache.bin", 50, ENGLISH.slice(0, 1)),
    ...PORTUGUESE.map((text, i) => cacheFile(`DBCache.bin${i + 1}.tmp`, i + 1, [text])),
  );
  await userEvent.selectOptions(language(), "enUS");
  expect(screen.getByRole("alert").textContent).toContain("Not in English: DBCache.bin1.tmp (Portuguese)");
  expect(screen.getByRole("alert").textContent).not.toContain("DBCache.bin (");
  expect(send.disabled).toBe(true);
});

test("a file is held back when a newer one leaves only its rows in another language", async () => {
  const send = await pick(
    cacheFile("DBCache.bin", 1, [...ENGLISH, ...PORTUGUESE], 70291),
    cacheFile("DBCache.bin1.tmp", 1, ENGLISH, 70300),
  );
  await userEvent.selectOptions(language(), "enUS");
  expect(screen.getByRole("alert").textContent).toContain("DBCache.bin (Portuguese)");
  expect(screen.getByRole("alert").textContent).not.toContain("DBCache.bin1.tmp");
  expect(send.disabled).toBe(true);
});

test("doubtful files from different builds can still be sent anyway", async () => {
  const send = await pick(...PORTUGUESE.map((text, i) => cacheFile(`DBCache.bin${i + 1}.tmp`, i + 1, [text], 70291 + i)));
  await userEvent.selectOptions(language(), "enUS");
  expect(send.textContent).toBe("Send anyway");
  await userEvent.click(send);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
});
