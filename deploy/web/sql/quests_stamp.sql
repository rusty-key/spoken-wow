-- How far along the quests data is, as one comparable string.
--
-- The quests section's stamp for scripts/db/check-synced.sh, in place of section_stamp.sql: its
-- packs also ship race and class variants, and deciding on one adds no row and touches no take, so
-- that stamp would call a laptop in step that still ships a rejected one.
--
-- Corpus, takes and recordings as section_stamp.sql reads them. A digest of the decisions, as the
-- newest one stands, and the highest id and count of what the site prepared from them.
-- Takes the same two psql variables.
select (select coalesce(max("id"), 0) || ':' || count(*) || ':'
               || coalesce(sum("id") filter (where "isCurrent"), 0)
          from :"corpus")
       || ' / takes ' ||
       (select coalesce(max("id"), 0) || ':' || count(*) || ':'
               || coalesce(sum("id") filter (where "isCurrent"), 0)
          from "take" where "source" = :'source')
       || ' / recordings ' ||
       (select coalesce(max("id"), 0) || ':' || count(*) filter (where "deletedAt" is null)
          from "recording" where "source" = :'source')
       || ' / variants ' ||
       (select count(*) || ':' || md5(coalesce(string_agg(
                 "id" || ':' || "state" || ':' || extract(epoch from "decidedAt"),
                 E'\n' order by "id"), ''))
          from "infill_variant" where "decidedAt" is not null)
       || ' / pieces ' ||
       (select coalesce(max("id"), 0) || ':' || count(*) from "infill_pieces")
       || ' / encodings ' ||
       (select coalesce(max("id"), 0) || ':' || count(*) from "infill_encoding");
