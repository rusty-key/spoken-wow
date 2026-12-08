---
name: release
description: Use when asked to release Spoken or Spoken Manager, or when invoked as /release [spoken|manager] [patch|minor|major]. Opens the release PR for both by default, or only the one named, skipping any whose changelog has nothing under Unreleased, then waits for it to merge and publishes the releases. Orders each release's notes by how much players will notice them, since the Discord announcement and the store pages list them in changelog order.
argument-hint: "[spoken|manager] [patch|minor|major]"
---

# Release

Two steps. First it opens one release PR that bumps the versions and turns `## Unreleased`
into the release's heading. Then it waits for a maintainer to merge that PR, and publishes
from the merge commit. It never merges the PR itself.

The Discord announcement (`scripts/lib/announce.mjs`), CurseForge, Wago and the Manager's own
release show the notes in the order the changelog lists them. Authors add bullets in merge order,
so the release PR puts them in order of importance to players.

## 1. What to release

- No product argument: Spoken and Spoken Manager. `spoken` (or `addon`): Spoken only.
  `manager`: Spoken Manager only. Anything else: stop and list these.
- A `patch`, `minor` or `major` argument sets the bump. With both products and one bump, it
  applies to both.
- Start from the newest master: fetch `origin`, and branch from `origin/master`.

| Product | Changelog | Version lives in | Tag |
| --- | --- | --- | --- |
| Spoken | `docs/spoken/CHANGELOG.md` | `## Version:` in every `.toc` under `addons/Spoken`, `addons/Spoken_Quests`, `addons/Spoken_Places`, `addons/Spoken_Readables`, `addons/Spoken_Bosses` and `addons/SpokenContributions`, and the `AddonVersion` literal in `addons/Spoken/Environment.lua` and `addons/Spoken_Quests/Environment.lua` | `spoken/vX.Y.Z` |
| Spoken Manager | `docs/manager/CHANGELOG.md` | `"version"` in `apps/manager/package.json` | `manager/vX.Y.Z` |

Find the `.toc` files by searching those six folders for the current version rather than from a
list: a new client's `.toc` must move too. Never bump a `.toc` outside them: the sound packs and
`Spoken_Developer` version on their own. Data files that happen to contain the version string are
not versions; leave them.

A product whose changelog has no `## Unreleased`, or one with no bullets under it, has nothing to
release: skip it and say so. If both are skipped, stop.

## 2. The version

Without a bump argument, choose one per product and give the reason in the PR body:

- `minor` when the notes add something players can now do or see, or an API for other addon
  authors.
- `patch` when they only fix things or polish what is already there.
- `major` only when asked.

Spoken and its modules share one version. Spoken Manager versions on its own.

## 3. Order the notes

Rank every bullet under `## Unreleased` from the player's side, most important first:

1. Fixes for something broken that many players hit: errors, silence, lines that stop or
   repeat, a stuttering game, a setting that does nothing.
2. New things most players will see or use without looking for them.
3. New settings and features a player has to go and find.
4. Fixes and polish that only some players notice: one client, one addon, one window, the
   controller UI.
5. Bullets for other addon authors (`For feature addons:` and the like), last.

Inside a rank, the change more players meet comes first. Rank by what the player notices, not
by the size of the change or who wrote it.

Only move bullets. Keep every bullet's text and credit as written, one bullet per change. If
two bullets describe the same change, or one breaks the note rules in `AGENTS.md`, say so in
the PR body instead of rewriting it.

## 4. Edit

- Rename `## Unreleased` to `## X.Y.Z — YYYY-MM-DD`, today's date, with the bullets in their
  new order. Leave no `## Unreleased` behind: the release scripts look for the version heading.
- Move each version location in the table above to the new version.

## 5. Check

Run, for each product released:

- `./scripts/spoken/check-changelog.sh` or `./scripts/manager/check-changelog.sh`.
- `node scripts/lib/announce.mjs spoken/vX.Y.Z` or `manager/vX.Y.Z`: its notes are what Discord
  will show, and must list the bullets in the new order.
- Spoken only: `make test-player`.

## 6. Commit and open the PR

- Branch `release/spoken-X.Y.Z-manager-A.B.C`, or the one product's part alone.
- Commit and title: `Spoken X.Y.Z, Spoken Manager A.B.C`, or the one product alone.
- PR against `master`, body under 120 words, as `AGENTS.md` asks:
  1. What releases, the bump chosen and why, and the new order: the top three or so bullets
     in a few words each, and why they lead. Name anything skipped for having no notes.
  2. Risk: in the changes already merged, not in this diff, plus what was not checked.
  3. `## How to test`: read each changelog section in the diff for order, then the
     players' steps that show the new version (for Spoken, `/sp diagnostics` in game; for the
     Manager, Settings).
  4. After merge, this skill publishes the releases.

## 7. Wait for the merge

Wait for the PR to merge; check its state now and then rather than asking. Never merge it.
If it closes without merging, stop and say so. If its versions or changelog headings changed
during review, publish what merged.

Then fetch `origin` and check out the merge commit, detached, in a clean tree. Everything below
runs there, so what ships is exactly what merged.

## 8. Publish

The store uploads need `CURSEFORGE_TOKEN` and `WAGO_TOKEN` from the repo-root `.env` of the tree
you publish from. If one is missing, stop and name it.

**Spoken.** The tag alone only makes a draft GitHub release.

1. `make package-spoken`, then `make release-spoken-dry`. Stop if the dry run fails.
2. `make release-spoken`: uploads the zip to CurseForge and Wago.
3. Tag the merge commit `spoken/vX.Y.Z` and push the tag. `release-addons.yaml` builds the
   draft GitHub release; wait for its run to pass.
4. Publish the draft: `gh release edit spoken/vX.Y.Z --draft=false`. Publishing posts the
   announcement to Discord (`announce-release.yaml`) and copies Spoken to the Manager's
   channel (`copy-spoken-to-channel.yaml`). Check that both runs pass.

**Spoken Manager.** Tag the merge commit `manager/vX.Y.Z` and push the tag. `manager.yml`
builds the installers, publishes the release and announces it. Wait for its run to pass.

If a step fails, stop there and report it with the failing run's link. Do not delete or move
a tag that was pushed, and do not upload again: say what is left to do.

Finish with the release links, and the store uploads' results.
