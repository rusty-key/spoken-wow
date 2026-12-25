// What a release builds: a page pack, exactly as before teams released, or a derived one, in
// one description that the builders and publish read without asking which it is.
//
// A team with plain packs in the language, where the language has a store page on the Manager's
// channel for the section, builds the page's pack: folders, title, version, icon and .toc as they
// always were. Every other release is derived from English's Manager folders for the section, each
// with the language and, for a team whose packs carry its slug, that slug
// (scripts/lib/packs.mjs derivedFolders). A derived pack has no page: its title names the language
// and team, its first version is 1.0.0 (publish.mjs bumps it from the channel after that), and its
// .toc names the team and, for a language Spoken does not build in, the language.
import { clientsOf, DEFAULT_GAME } from "../../pipelines/lib/games.mjs";
import { BASE_LOCALE } from "../../pipelines/lib/locales.mjs";
import { derivedFolders, findPack, loadPacks, managerFolders, packsFor, packSlug } from "../lib/packs.mjs";
import { keepsCommittedFolder } from "./stage-pack.mjs";

/**
 * `team` is releaseTeam's (release-team.mjs), with a voice actor team's `actors` (liveActors). The plan:
 *
 * - `folders`: `{ folder, section, lang, pack, title, version, team, authors, clients? }` each. `title` null keeps
 *   the build's own (English's quests packs); `version` null is English's, from its changelog
 *   (quests) or its .toc; `team` is the one index-v2.json lists the pack under (listedTeam), and
 *   `authors` the names it credits the pack to, `clients` the games a Retail pack is made for.
 * - `game`: whose text the pack holds, Classic's where the team says nothing.
 * - `toc`: the .toc keys the release adds: a derived pack's team and language, a voice actor
 *   team's actors with `author`, its Author line, and any pack's donation link with its team's name.
 * - `readmePage`: the store page whose body is the README, or null to keep the folder's own.
 * - `badgeOptional`: with no badge drawn for its language the pack wears English's mark, where a
 *   page pack's missing badge is an error.
 */
export function releasePlan(section, lang, team, packs = loadPacks()) {
  const pages = managerFolders(packs).filter((p) => p.section === section && p.lang === lang);
  const plan = team.packName === "plain" && pages.length > 0 ? pagePlan(section, lang, team, pages, packs) : derivedPlan(section, lang, team, packs);
  // The actors whose recordings ship are credited as the pack's author.
  let toc = team.kind === "va"
    ? { ...plan.toc, actors: team.actors.join(", "), author: ["rusty", ...team.actors].join(", ") }
    : plan.toc;
  // An official team's plain packs name no team, so the link carries the name to thank.
  if (team.donation) toc = { ...toc, donation: team.donation, donationName: team.name };
  const game = team.game ?? DEFAULT_GAME;
  const clients = clientsOf(game);
  return { ...plan, game, toc, folders: plan.folders.map((f) => ({ ...f, authors: team.authors, ...(clients ? { clients } : {}) })) };
}

/**
 * The team index-v2.json lists a pack under, which the Manager labels it with: none for an
 * official team with plain packs, page or not, whose packs are Spoken's own.
 */
function listedTeam(team) {
  return team.official && team.packName === "plain" ? null : { slug: team.slug, name: team.name, official: team.official };
}

/**
 * Whether the plan needs team releases open (SPOKEN_TEAM_RELEASES=1): it lists a team. The same
 * teams the site refuses where they are closed (apps/web/src/lib/releases/droplet.ts
 * releasesClosedFor), so a press the site accepts is one the job builds.
 */
export function needsTeamReleases(plan) {
  return plan.folders.some((p) => p.team !== null);
}

function pagePlan(section, lang, team, pages, packs) {
  const plan = { toc: {}, badgeOptional: false };
  if (section === "quests") {
    const own = packsFor("quests", lang, packs);
    const folders = pages.map(({ folder }) => {
      const page = own.find((p) => p.folder === folder);
      if (!page) throw new Error(`${folder} has no quests page for ${lang}`);
      const title = lang === BASE_LOCALE ? null : page.name;
      return { folder, section, lang, pack: page.pack, title, version: page.version, team: listedTeam(team) };
    });
    return { ...plan, folders, readmePage: null };
  }
  const page = findPack(section, lang, null, packs);
  const folders = pages
    .filter((p) => p.folder === page.folder)
    .map(({ folder }) => ({ folder, section, lang, pack: page.pack, title: page.name, version: page.version, team: listedTeam(team) }));
  return { ...plan, folders, readmePage: keepsCommittedFolder(section, page.folder) ? null : page.page };
}

function derivedPlan(section, lang, team, packs) {
  const slug = packSlug(team);
  const english = packsFor(section, BASE_LOCALE, packs);
  const listed = listedTeam(team);
  const folders = derivedFolders(section, lang, slug, packs, team.game).map(({ folder, english: englishFolder }) => {
    const page = english.find((p) => p.folder === englishFolder);
    if (!page) throw new Error(`${englishFolder} has no English page to name a derived pack after`);
    // "Spoken Audio: Places" is English's; "Spoken Japanese Audio: Places" a language's.
    const title = page.name.replace(/^Spoken Audio:/, `Spoken ${team.language.name} Audio:`) + (slug ? ` (${team.name})` : "");
    return { folder, section, lang, pack: page.pack, title, version: "1.0.0", team: listed };
  });
  const toc = {
    ...(slug ? { team: slug, teamName: team.name } : {}),
    ...(team.language.client ? {} : { languageName: team.language.name, languageNative: team.language.native }),
  };
  // English's README, which the folder already holds, stays.
  return { folders, toc, readmePage: null, badgeOptional: true };
}
