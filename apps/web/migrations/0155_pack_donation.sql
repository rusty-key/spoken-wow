-- The donation page a team's admin names for its packs in one language. The team's next release
-- of each section writes it into the packs' .toc, where Spoken's settings and the Spoken Manager
-- show it. The site checks the host against the donation services it accepts; the schema keeps
-- out anything that is not one plain https address.
create table "pack_donation" (
  "teamId"    uuid        not null default spoken_team() references "team" ("id"),
  "lang"      text        not null,
  "url"       text        not null check (char_length("url") <= 200 and "url" ~ '^https://[^\s|]+$'),
  "updatedBy" text        references "user" ("id") on delete set null,
  "updated"   timestamptz not null default now(),
  primary key ("teamId", "lang")
);

alter table "pack_donation" enable row level security;
alter table "pack_donation" force row level security;
create policy "team_isolation" on "pack_donation"
  using ("teamId" = spoken_team() or spoken_all_teams())
  with check ("teamId" = spoken_team() or spoken_all_teams());
