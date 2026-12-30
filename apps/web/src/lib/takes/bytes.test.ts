import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { writeAtomic } from "./bytes";

it("writes one file many times at once, and leaves nothing beside it", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "write-atomic-"));
  try {
    await Promise.all(Array.from({ length: 20 }, () => writeAtomic(path.join(dir, "a.mp3"), Buffer.from("same"))));
    expect(await fs.readdir(dir)).toEqual(["a.mp3"]);
    expect(await fs.readFile(path.join(dir, "a.mp3"), "utf8")).toBe("same");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
