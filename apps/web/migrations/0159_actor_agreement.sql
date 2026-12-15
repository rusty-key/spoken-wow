-- THE VOICE ACTING & AI PROTECTION AGREEMENT, accepted on the site. Additive. The app role's
-- grants come from default privileges. No row level security: an agreement is between a person
-- and the project, whichever team they record for.
--
-- Each row is the evidence of one acceptance, so it keeps the words as they were accepted (the
-- version, the translation shown beside the English, the SHA-256 of what the page showed, and the
-- filled text itself, from which every later copy is drawn) and who accepted them. It outlives the account: a withdrawn or deleted voice actor's acceptance
-- is still the proof of what was licensed.
create table "actor_agreement" (
  "id"          uuid        primary key default gen_random_uuid(),
  "userId"      text        references "user" ("id") on delete set null,
  "version"     text        not null,
  "textSha256"  text        not null check ("textSha256" ~ '^[0-9a-f]{64}$'),
  -- The translation shown beside the binding English; null when English stood alone.
  "shownLang"   text,
  -- The filled text, English first: the words in the code move on with each version.
  "signed"      jsonb       not null check (jsonb_typeof("signed") = 'array'),
  "legalName"   text        not null check (length(btrim("legalName")) > 0),
  "creditName"  text        not null check (length(btrim("creditName")) > 0),
  "email"       text        not null,
  "adult"       boolean     not null check ("adult"),
  "acceptedAt"  timestamptz not null default now(),
  "ipAddress"   text,
  "userAgent"   text,
  "withdrawnAt" timestamptz,
  "withdrawNote" text
);

-- One standing acceptance per person and version: a second click must not make a second contract.
create unique index "actor_agreement_standing_idx" on "actor_agreement" ("userId", "version")
  where "withdrawnAt" is null;

-- A withdrawal is the record that removal is owed, so it is never undone by an update. The
-- account may still go: deleting a user sets "userId" null.
create function "actor_agreement_frozen"() returns trigger
language plpgsql as $$
begin
  if old."withdrawnAt" is not null
     and (new."withdrawnAt", new."withdrawNote") is distinct from (old."withdrawnAt", old."withdrawNote") then
    raise exception 'a withdrawal is never undone';
  end if;
  if (new."version", new."textSha256", new."shownLang", new."signed", new."legalName", new."creditName", new."email", new."adult",
      new."acceptedAt", new."ipAddress", new."userAgent")
     is distinct from
     (old."version", old."textSha256", old."shownLang", old."signed", old."legalName", old."creditName", old."email", old."adult",
      old."acceptedAt", old."ipAddress", old."userAgent") then
    raise exception 'an accepted agreement only gains a withdrawal';
  end if;
  return new;
end
$$;

create trigger "actor_agreement_frozen"
  before update on "actor_agreement"
  for each row execute function "actor_agreement_frozen"();

-- The acceptance each upload was licensed under. A grant of rights in performances not yet
-- made needs written form in Germany (UrhG 40 via 79), so the licence attaches upload by upload.
-- Null on recordings from before the agreement.
alter table "recording" add column "agreementId" uuid references "actor_agreement" ("id");
