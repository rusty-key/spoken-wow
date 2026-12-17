// Which schema a build was made for. No "server-only": next.config.ts reads it at build.
import fs from "node:fs";
import path from "node:path";

import type { ClientBase } from "pg";

/** The newest migration in `dir` by name, or null when it has none or cannot be read. */
export function newestMigrationIn(dir: string): string | null {
  try {
    const names = fs.readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
    return names.at(-1) ?? null;
  } catch {
    return null;
  }
}

/**
 * The newest migration this build ships. next.config.ts bakes it in, since a process can
 * outlive its release directory; a test or script has no bake and reads the checkout.
 */
export function builtFor(): string | null {
  return process.env.SPOKEN_NEWEST_MIGRATION || newestMigrationIn(path.join(process.cwd(), "migrations"));
}

/** The migrations the database has applied that are newer than `newest`, oldest first. */
export async function newerMigrations(client: Pick<ClientBase, "query">, newest: string): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(
    `select "name" from "schema_migrations" where "name" > $1 order by "name"`,
    [newest],
  );
  return rows.map((row) => row.name);
}
