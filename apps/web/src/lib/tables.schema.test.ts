/**
 * Each game's tables have one shape. The site reads them with the same SQL, so a migration that
 * changes Classic's copy alone breaks Retail's pages the first time one asks for the new column.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/lib/db";
import { GAME_TABLES } from "./tables";

const ready = Boolean(process.env.DATABASE_URL);
const SCHEMAS = ["public", "retail"];

/** `sql` run for each schema as $1, with the tables as $2. */
async function perSchema(sql: string): Promise<unknown[][]> {
  return Promise.all(
    SCHEMAS.map(async (schema) => (await db().query(sql, [schema, GAME_TABLES])).rows),
  );
}

/** What a definition says without the schema's name, so both games' can be compared. */
const bare = (column: string) => `replace(replace(${column}, 'retail.', ''), 'public.', '')`;

describe.skipIf(!ready)("the games' tables", () => {
  afterAll(closeDb);

  it("have the same columns, defaults included", async () => {
    const [classic, retail] = await perSchema(
      `select table_name, column_name, data_type, udt_name, is_nullable, is_generated,
              ${bare("column_default")} as "default"
         from information_schema.columns
        where table_schema = $1 and table_name = any($2)
        order by 1, 2`,
    );
    expect(new Set(classic.map((row) => (row as { table_name: string }).table_name))).toEqual(new Set(GAME_TABLES));
    expect(retail).toEqual(classic);
  });

  it("have the same constraints", async () => {
    const [classic, retail] = await perSchema(
      `select t.relname, c.contype, ${bare("pg_get_constraintdef(c.oid)")} as "def"
         from pg_constraint c join pg_class t on t.oid = c.conrelid
        where t.relnamespace = $1::regnamespace and t.relname = any($2)
        order by 1, 2, 3`,
    );
    expect(classic.length).toBeGreaterThan(0);
    expect(retail).toEqual(classic);
  });

  it("have the same indexes", async () => {
    const [classic, retail] = await perSchema(
      `select tablename, substring(indexdef from '^CREATE (UNIQUE )?INDEX') as "unique",
              substring(indexdef from ' USING .*$') as "def"
         from pg_indexes where schemaname = $1 and tablename = any($2)
        order by 1, 3, 2 nulls first`,
    );
    expect(classic.length).toBeGreaterThan(0);
    expect(retail).toEqual(classic);
  });

  it("have the same triggers, each game's calling its own functions", async () => {
    // Barks are Classic's alone.
    const [classic, retail] = await perSchema(
      `select t.relname, g.tgname, ${bare("pg_get_triggerdef(g.oid)")} as "def"
         from pg_trigger g join pg_class t on t.oid = g.tgrelid
        where not g.tgisinternal and g.tgname not like 'npc_bark%'
          and t.relnamespace = $1::regnamespace and t.relname = any($2)
        order by 1, 2`,
    );
    expect(classic.length).toBeGreaterThan(0);
    expect(retail).toEqual(classic);
    const { rows } = await db().query(
      `select g.tgname from pg_trigger g join pg_class t on t.oid = g.tgrelid join pg_proc p on p.oid = g.tgfoid
        where not g.tgisinternal and t.relnamespace = 'retail'::regnamespace and p.pronamespace <> t.relnamespace`,
    );
    expect(rows).toEqual([]);
  });

  it("are isolated by team in the same places", async () => {
    const [classic, retail] = await perSchema(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity, p.polname, p.polcmd,
              pg_get_expr(p.polqual, p.polrelid) as "using", pg_get_expr(p.polwithcheck, p.polrelid) as "check"
         from pg_class c left join pg_policy p on p.polrelid = c.oid
        where c.relkind = 'r' and c.relnamespace = $1::regnamespace and c.relname = any($2)
        order by 1, 4`,
    );
    expect(retail).toEqual(classic);
  });

  it("let the app's role read and write both", async () => {
    const [classic, retail] = await perSchema(
      `select t."name", p."privilege",
              has_table_privilege('spoken_app', format('%I.%I', $1::text, t."name"), p."privilege") as "may"
         from unnest($2::text[]) t("name"), unnest(array['select', 'insert', 'update', 'delete']) p("privilege")
        order by 1, 2`,
    );
    expect(retail).toEqual(classic);
  });
});

describe.skipIf(!ready)("Retail's names", () => {
  afterAll(closeDb);

  it("come from Retail's text and leave Classic's alone", async () => {
    const client = await db().connect();
    try {
      await client.query("begin");
      await client.query(
        `insert into "retail"."lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "name", "full", "short")
         values ('s:0:retail-test', 'enUS', 1, true, 'scraped', 0, 'subzone', 'Retail only', 'Text.', 'Text.')`,
      );
      const names = async (schema: string) =>
        (await client.query(`select "name" from "${schema}"."entity_name" where "entityId" = 's:0:retail-test'`)).rows;
      expect(await names("retail")).toEqual([{ name: "Retail only" }]);
      expect(await names("public")).toEqual([]);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});
