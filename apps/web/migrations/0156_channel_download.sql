-- What Spoken Managers fetched from packs.spoken.quest, per hour, as Cloudflare's zone analytics
-- count it: each pack revision's manifest, which a Manager fetches once per install, and Spoken's
-- zips. Cloudflare keeps these counts for 31 days only, so the site copies them here every hour and
-- /back/downloads reads them from here.
create table if not exists "channel_download" (
  "path"     text        not null check ("path" ~ '^/(packs|blobs)/'),
  "hour"     timestamptz not null,
  "requests" integer     not null check ("requests" >= 0),
  -- A zip's product and version, such as "spoken 3.13.2", from the channel's index when it was
  -- pulled: the index forgets old zips, and the path alone is a sha256. Null for a manifest,
  -- whose path names its pack and revision.
  "label"    text,
  primary key ("path", "hour")
);

create index if not exists "channel_download_hour_idx" on "channel_download" ("hour");
