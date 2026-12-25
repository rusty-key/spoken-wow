-- Race and class variants as their packs ship them (docs/quests/README.md, "Saying a real race or
-- class"). Each is kept under the archive's `encodings/`, like take_encoding's and take_pieces' Oggs,
-- and per profile, so a team that changes profile gets new ones without buying a variant again.
--
-- `infill_pieces` is the take cut at its plan's `cuts`, one array entry per piece in order. Empty
-- arrays mean the plan has no cut: the line ships as its one file, and its variants replace it whole.
-- `infill_encoding` is one variant's phrase.
-- `encodeError` is why a plan's approved variants could not be encoded, until they are.
--
-- Additive: the previous release reads nothing here.

alter table "infill_plan" add column "encodeError" text;

create table "infill_pieces" (
  "id"             bigserial   primary key,
  "planId"         bigint      not null references "infill_plan" ("id") on delete cascade,
  "profile"        text        not null,
  "encodedSha256s" text[]      not null default '{}',
  "bytes"          integer[]   not null default '{}',
  "lengthsSec"     numeric[]   not null default '{}',
  "createdAt"      timestamptz not null default now(),
  unique ("planId", "profile"),
  check (cardinality("encodedSha256s") = cardinality("bytes") and cardinality("bytes") = cardinality("lengthsSec"))
);

create table "infill_encoding" (
  "id"            bigserial   primary key,
  "variantId"     bigint      not null references "infill_variant" ("id") on delete cascade,
  "profile"       text        not null,
  "encodedSha256" text        not null,
  "bytes"         integer     not null,
  "lengthSec"     numeric     not null check ("lengthSec" > 0),
  "createdAt"     timestamptz not null default now(),
  unique ("variantId", "profile")
);
