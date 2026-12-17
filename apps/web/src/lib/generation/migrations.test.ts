import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { newestMigrationIn } from "./migrations";

describe("newestMigrationIn", () => {
  let dir: string | null = null;

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("is the last .sql by name", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
    for (const name of ["0002_b.sql", "0010_c.sql", "0001_a.sql", "README.md"]) fs.writeFileSync(path.join(dir, name), "");

    expect(newestMigrationIn(dir)).toBe("0010_c.sql");
  });

  it("is null for a directory that is gone", () => {
    expect(newestMigrationIn(path.join(os.tmpdir(), "no-such-migrations-dir"))).toBeNull();
  });
});
