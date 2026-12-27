-- Retail's player words, apart from Classic's "playerWords" so neither game's text maintainers
-- change what the other voices. They start empty: a built-in language says Spoken's own words, and
-- any other voices no line holding a token until its Retail maintainers write them.
alter table "language"
  add column "retailPlayerWords" jsonb
    check ("retailPlayerWords" is null or jsonb_typeof("retailPlayerWords") = 'object');
