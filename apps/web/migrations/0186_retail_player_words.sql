-- RETAIL'S PLAYER WORDS. "playerWords" was said by both games' teams, so a text maintainer of one
-- changed what the other voices. It is Classic's now, and Retail's words are here. They start empty
-- rather than as a copy: a built-in language then says Spoken's own words, and any other voices no
-- line holding a token until its Retail maintainers write them.
--
-- Additive: the previous release never reads the column.
alter table "language"
  add column "retailPlayerWords" jsonb
    check ("retailPlayerWords" is null or jsonb_typeof("retailPlayerWords") = 'object');
