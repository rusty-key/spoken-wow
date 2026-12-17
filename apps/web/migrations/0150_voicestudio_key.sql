-- One VoiceStudio connection per person: its URL, optional key, model and concurrency, sealed as
-- one JSON value. The URL is sealed too because it names somebody's private machine.
--
-- The same columns as the other key tables. "hint" is the service's host; "tier" stays NULL.
create table "voicestudio_key" (
  "userId" text not null primary key references "user" ("id") on delete cascade,
  "ciphertext" text not null,
  "iv" text not null,
  "tag" text not null,
  "hint" text not null,
  -- When the service last answered its voice list, which is when it was saved.
  "verifiedAt" timestamptz,
  "tier" text,
  "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
  "updatedAt" timestamptz default CURRENT_TIMESTAMP not null
);
