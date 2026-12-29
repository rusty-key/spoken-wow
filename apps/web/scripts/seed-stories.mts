/**
 * Put the two test stories into a development database. A story that is already there is left alone.
 *
 *   cd apps/web
 *   ADMIN_EMAIL=you@example.com npx tsx --conditions=react-server scripts/seed-stories.mts spoken_dev
 *
 * ADMIN_EMAIL is the account the stories are saved under. DATABASE_URL comes from .env.local
 * unless it is already set, and must be the database named.
 * --conditions=react-server is what lets "server-only" be imported outside Next.
 */
import fs from "node:fs/promises";
import path from "node:path";

// Before any app module reads process.env.
process.loadEnvFile(".env.local");

const { closeDb, query } = await import("@/lib/db");
const { seedTarget } = await import("@/lib/stories/seed");
const { readStory, saveStory } = await import("@/lib/stories/store");

const FIXTURES = path.join("scripts", "fixtures", "stories");

async function seed(): Promise<void> {
  const [{ name }] = await query<{ name: string }>(`select current_database() as "name"`);
  const refusal = seedTarget(process.argv[2], name);
  if (refusal) throw new Error(refusal);

  const email = process.env.ADMIN_EMAIL;
  if (!email) throw new Error("ADMIN_EMAIL is required: whose account the stories are saved under");
  const [user] = await query<{ id: string }>(`select "id" from "user" where "email" = $1`, [email]);
  if (!user) throw new Error(`no user ${email} in ${name}`);

  const files = (await fs.readdir(FIXTURES)).filter((file) => file.endsWith(".json")).sort();
  for (const file of files) {
    const id = path.basename(file, ".json");
    if (await readStory(id)) {
      console.log(`${id}: skipped, already there`);
      continue;
    }
    const input: unknown = JSON.parse(await fs.readFile(path.join(FIXTURES, file), "utf8"));
    const { added } = await saveStory({
      id,
      input,
      expectedVersion: null,
      note: "Test data",
      by: user.id,
      origin: "uploaded",
    });
    console.log(`${id}: created, ${added} lines`);
  }
}

try {
  await seed();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
