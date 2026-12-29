// The corpus rows Books.lua is written from, in one language. A voice pack's content is written
// from the same rows in its own language, so a book has one title rule wherever it ships.

const quoted = (name) => `"${name}"`;

/**
 * Every current page in the language `$1`, ordered by book and page number, with the language of
 * its line. Only a minted book takes its owner's name: an extracted book keeps its first page's
 * title, which book-info.mjs types and filters by, so a site edit to an owner's name cannot regroup it.
 *
 * @param table a table's name as the query writes it, for another game's schema
 * @param options.anyLanguage each page in English where it has an English line, else in another
 *   language, and no `$1`: a book contributed in Spanish alone is still a book to place
 */
export function corpusSql(table = quoted, { anyLanguage = false } = {}) {
  const line = anyLanguage
    ? `join lateral (select l."lang", l."title", l."text" from ${table("book_line")} l
                      where l."lineId" = p."lineId" and l."isCurrent"
                      order by (l."lang" = 'enUS') desc, l."lang" limit 1) l on true`
    : `join ${table("book_line")} l on l."lineId" = p."lineId" and l."lang" = $1 and l."isCurrent"`;
  return `select coalesce(p."pageTextId"::text, substr(p."lineId", 3)) as "pageId", p."bookId", p."pageNumber",
            count(*) over (partition by p."bookId")::int as "pageCount", l."lang", l."title", l."text",
            case when p."pageTextId" is null then coalesce((select n."name" from ${table("entity_name")} n
                       where n."kind" = case p."ownerKind" when 'object' then 'gameobject' else 'item' end
                         and n."entityId" = p."ownerIds"[1]::text and n."lang" = l."lang" and n."isCurrent"
                       limit 1), l."title") end as "bookTitle",
            p."ownerKind", p."ownerIds"
       from ${table("book_page")} p
       ${line}
      where p."aliasOf" is null
      order by p."bookId", p."pageNumber"`;
}

/**
 * The pages merged into another, by the id the addon knows each by: what players' progress and packs
 * made before the merge still name. `bookId` is null where the old book still has a page of its own.
 */
export function mergedSql(table = quoted) {
  return `select substr(p."lineId", 3) as "from", coalesce(t."pageTextId"::text, substr(t."lineId", 3)) as "to",
            case when not exists (select 1 from ${table("book_page")} o
                                   where o."bookId" = p."bookId" and o."aliasOf" is null) then p."bookId" end as "bookId",
            t."bookId" as "toBookId"
       from ${table("book_page")} p
       join ${table("book_page")} t on t."lineId" = p."aliasOf"
      order by p."lineId"`;
}
