-- A CORRECTION'S TEXT IS WHAT THE CLIENT SHOWS. Accepting one used to change only "text" and keep the
-- old "localeText", so the words it replaced still counted as in the corpus: a player's other wording
-- of the moment was refused as already there. Edits on top of a correction copied the stale text.
--
-- Additive: the previous release already writes both columns on an accept.
update "quest_line" l
   set "localeText" = c."text"
  from "quest_line" c
 where l."lang" <> 'enUS' and l."origin" = 'edited'
   and c."lineId" = l."lineId" and c."variant" = l."variant" and c."lang" = l."lang"
   and c."note" like 'correction from the game, contribution #%'
   and c."version" = (select max(v."version") from "quest_line" v
                       where v."lineId" = l."lineId" and v."variant" = l."variant" and v."lang" = l."lang"
                         and v."version" <= l."version"
                         and v."note" like 'correction from the game, contribution #%')
   and l."localeText" is not distinct from c."localeText"
   and l."localeText" is distinct from c."text";

update "retail"."quest_line" l
   set "localeText" = c."text"
  from "retail"."quest_line" c
 where l."lang" <> 'enUS' and l."origin" = 'edited'
   and c."lineId" = l."lineId" and c."variant" = l."variant" and c."lang" = l."lang"
   and c."note" like 'correction from the game, contribution #%'
   and c."version" = (select max(v."version") from "retail"."quest_line" v
                       where v."lineId" = l."lineId" and v."variant" = l."variant" and v."lang" = l."lang"
                         and v."version" <= l."version"
                         and v."note" like 'correction from the game, contribution #%')
   and l."localeText" is not distinct from c."localeText"
   and l."localeText" is distinct from c."text";
