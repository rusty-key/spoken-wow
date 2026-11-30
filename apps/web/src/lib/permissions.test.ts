import { describe, expect, it } from "vitest";

import { allLangs, registerLanguages } from "./lang";
import {
  can,
  canGrant,
  langsWhere,
  maySwitchTo,
  siteSwitchHidden,
  spendsCredits,
  worksIn,
  canConfigureGeneration,
  canManageVoices,
  isAdmin,
  isRole,
  roleLabel,
  ROLES,
  roles,
  type Grant,
} from "./permissions";

describe("isAdmin", () => {
  it("admits only the admin role", () => {
    expect(isAdmin("admin")).toBe(true);
    expect(isAdmin("member")).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
  });
});

describe("canManageVoices", () => {
  it("admits a global admin anywhere, and a language's admin only there", () => {
    expect(canManageVoices({ role: "admin", grants: [] }, "frFR")).toBe(true);
    const frAdmin = { role: "member", grants: [{ lang: "frFR", capability: "admin" }] as Grant[] };
    expect(canManageVoices(frAdmin, "frFR")).toBe(true);
    expect(canManageVoices(frAdmin, "deDE")).toBe(false);
  });

  it("refuses every other capability, and nobody signed in", () => {
    const grants: Grant[] = (["text", "edit", "regenerate", "configure", "ignore", "record"] as const).map(
      (capability) => ({ lang: "frFR", capability }),
    );
    expect(canManageVoices({ role: "member", grants }, "frFR")).toBe(false);
    expect(canManageVoices(null, "frFR")).toBe(false);
  });
});

describe("canConfigureGeneration", () => {
  it("admits only admins", () => {
    expect(canConfigureGeneration("admin")).toBe(true);
    expect(canConfigureGeneration("member")).toBe(false);
    expect(canConfigureGeneration(null)).toBe(false);
  });
});

describe("isRole", () => {
  it("accepts every declared role and nothing else", () => {
    for (const role of ROLES) expect(isRole(role)).toBe(true);
    expect(isRole("root")).toBe(false);
    // Retired by 0045, which turned it into English grants.
    expect(isRole("collaborator")).toBe(false);
    // Retired by 0107, when any member could submit packs.
    expect(isRole("pack_author")).toBe(false);
    expect(isRole(null)).toBe(false);
  });
});

describe("roleLabel", () => {
  it("names each role as the UI does, a missing one as member and an unknown one as stored", () => {
    expect(roleLabel("member")).toBe("Member");
    expect(roleLabel("admin")).toBe("Admin");
    expect(roleLabel(null)).toBe("Member");
    expect(roleLabel("root")).toBe("root");
  });
});

// The access-control grants are what the admin plugin itself enforces, so they have to
// agree with the isAdmin/canManageVoices helpers the UI uses.
describe("access control", () => {
  it("grants voiceline regeneration to admin alone -- anybody else holds it by language", () => {
    const permission = { voiceline: ["regenerate"] } as const;
    expect(roles.member.authorize(permission).success).toBe(false);
    expect(roles.admin.authorize(permission).success).toBe(true);
  });

  it("grants generation configuration to admin alone", () => {
    const permission = { voiceline: ["configure"] } as const;
    expect(roles.member.authorize(permission).success).toBe(false);
    expect(roles.admin.authorize(permission).success).toBe(true);
  });

  it("grants voice management to admin alone", () => {
    const permission = { voice: ["manage"] } as const;
    expect(roles.member.authorize(permission).success).toBe(false);
    expect(roles.admin.authorize(permission).success).toBe(true);
  });

  it("keeps user management on admin alone", () => {
    const permission = { user: ["set-role", "list"] } as const;
    expect(roles.member.authorize(permission).success).toBe(false);
    expect(roles.admin.authorize(permission).success).toBe(true);
  });

  it("declares a role object for every name in ROLES", () => {
    expect(Object.keys(roles).sort()).toEqual([...ROLES].sort());
  });
});

describe("per-language permissions", () => {
  const member = (grants: Grant[]) => ({ role: "member", grants });

  it("gives a global admin everything, everywhere", () => {
    expect(can({ role: "admin", grants: [] }, "configure", "ptBR")).toBe(true);
  });

  it("treats English as a language like the rest: what its grants say, and no more", () => {
    // What the retired collaborator role became in 0045.
    const english = member([
      { lang: "enUS", capability: "edit" },
      { lang: "enUS", capability: "regenerate" },
    ]);
    expect(can(english, "edit", "enUS")).toBe(true);
    expect(can(english, "regenerate", "enUS")).toBe(true);
    expect(can(english, "configure", "enUS")).toBe(false);
    expect(can(english, "edit", "ptBR")).toBe(false);
    // A role left behind by a release before 0045 is worth nothing on its own.
    expect(can({ role: "collaborator", grants: [] }, "edit", "enUS")).toBe(false);
  });

  it("lets a translator write their language and nothing else", () => {
    const translator = member([{ lang: "ptBR", capability: "edit" }]);
    expect(can(translator, "edit", "ptBR")).toBe(true);
    expect(can(translator, "regenerate", "ptBR")).toBe(false);
    expect(can(translator, "edit", "enUS")).toBe(false);
    expect(can(translator, "edit", "deDE")).toBe(false);
  });

  it("makes a language's admin everything in it, and a granter of everything in it", () => {
    const lead = member([{ lang: "ptBR", capability: "admin" }]);
    expect(can(lead, "ignore", "ptBR")).toBe(true);
    expect(canGrant(lead, "regenerate", "ptBR", false)).toBe(true);
    expect(canGrant(lead, "regenerate", "deDE", false)).toBe(false);
  });

  it("lets a voice actor record their language, and a language admin make one", () => {
    const actor = member([{ lang: "deDE", capability: "record" }]);
    expect(can(actor, "record", "deDE")).toBe(true);
    expect(can(actor, "record", "frFR")).toBe(false);
    expect(can(actor, "edit", "deDE")).toBe(false);
    expect(can(actor, "regenerate", "deDE")).toBe(false);
    // A language's admin may record in it, as they may do everything there...
    const lead = member([{ lang: "deDE", capability: "admin" }]);
    expect(can(lead, "record", "deDE")).toBe(true);
    expect(canGrant(lead, "record", "deDE", false)).toBe(true);
    expect(canGrant(lead, "record", "frFR", false)).toBe(false);
    expect(canGrant({ role: "admin", grants: [] }, "record", "deDE", false)).toBe(true);
  });

  it("keeps original text from a language's admin unless a site owner appointed them", () => {
    const lead = member([{ lang: "deDE", capability: "admin" }]);
    expect(can(lead, "edit", "deDE")).toBe(true);
    expect(can(lead, "text", "deDE")).toBe(false);
    const owner = { role: "admin", grants: [] };
    expect(can(owner, "edit", "deDE")).toBe(true);
    expect(can(owner, "text", "deDE")).toBe(true);
    expect(can(member([{ lang: "deDE", capability: "text" }]), "text", "deDE")).toBe(true);
    expect(can(member([{ lang: "deDE", capability: "text" }]), "edit", "deDE")).toBe(false);
  });

  it("lets only a site owner appoint a text maintainer", () => {
    const lead = member([{ lang: "deDE", capability: "admin" }]);
    expect(canGrant(lead, "text", "deDE", false)).toBe(false);
    expect(canGrant({ role: "admin", grants: [] }, "text", "deDE", false)).toBe(true);
    for (const capability of ["edit", "admin"] as const) {
      expect(canGrant(lead, capability, "deDE", false)).toBe(true);
      expect(canGrant(lead, capability, "frFR", false)).toBe(false);
    }
  });

  it("lists the languages somebody may act in", () => {
    expect(langsWhere({ role: "admin", grants: [] }, "regenerate")).toHaveLength(allLangs().length);
    expect(langsWhere(member([{ lang: "enUS", capability: "regenerate" }]), "regenerate")).toEqual([
      "enUS",
    ]);
    expect(langsWhere(member([{ lang: "ptBR", capability: "admin" }]), "regenerate")).toEqual([
      "ptBR",
    ]);
    expect(langsWhere(member([{ lang: "ptBR", capability: "edit" }]), "regenerate")).toEqual([]);
    expect(langsWhere(null, "regenerate")).toEqual([]);
  });

  it("lets anybody who regenerates or configures anywhere hold a key", () => {
    expect(spendsCredits(member([{ lang: "enUS", capability: "regenerate" }]))).toBe(true);
    expect(spendsCredits(member([{ lang: "ptBR", capability: "regenerate" }]))).toBe(true);
    expect(spendsCredits(member([{ lang: "ptBR", capability: "configure" }]))).toBe(true);
    expect(spendsCredits(member([{ lang: "ptBR", capability: "edit" }]))).toBe(false);
    expect(spendsCredits(member([]))).toBe(false);
  });

  it("lets somebody working in a language see it before it is switched on", () => {
    expect(worksIn(member([{ lang: "ptBR", capability: "edit" }]), "ptBR")).toBe(true);
    expect(worksIn(member([]), "ptBR")).toBe(false);
  });

  it("offers the header's switch only the languages the page it is on would open", () => {
    const chinese = member([{ lang: "zhCN", capability: "admin" }, { lang: "zhTW", capability: "admin" }]);
    // A language's admin holds every team capability there, and `text` is deliberately not one.
    expect(maySwitchTo(chinese, "zhCN", "/player-words")).toBe(false);
    expect(maySwitchTo(chinese, "zhCN", "/contributions/quests")).toBe(false);
    expect(maySwitchTo(chinese, "zhCN", "/reports/quests")).toBe(true);
    expect(maySwitchTo(chinese, "zhCN", "/activity")).toBe(true);
    // /admin asks nothing of a language: its ?lang= names the team, and a signed-in reader's own
    // setting is what the segment becomes, so every language renders the same page there.
    expect(maySwitchTo(chinese, "jaJP", "/admin")).toBe(true);
    expect(maySwitchTo(chinese, "jaJP", "/admin/packs")).toBe(true);

    // One capability is not another: what opens /reports does not open /activity.
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "edit" }]), "zhCN", "/activity")).toBe(false);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "edit" }]), "zhCN", "/lexicon")).toBe(false);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "edit" }]), "zhCN", "/missing-audio")).toBe(true);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "configure" }]), "zhCN", "/lexicon")).toBe(true);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "text" }]), "zhCN", "/missing-audio")).toBe(false);
    const cutter = member([{ lang: "zhCN", capability: "regenerate" }]);
    expect(maySwitchTo(cutter, "zhCN", "/voices")).toBe(true);
    expect(maySwitchTo(cutter, "zhCN", "/voices/design")).toBe(true);
    expect(maySwitchTo(cutter, "zhCN", "/reports/quests")).toBe(false);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "text" }]), "zhCN", "/voices")).toBe(false);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "edit" }]), "zhCN", "/voices/design")).toBe(false);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "edit" }]), "zhCN", "/reports/quests")).toBe(true);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "text" }]), "zhCN", "/reports/quests")).toBe(true);

    // game-data reads English whatever the address.
    expect(maySwitchTo(cutter, "zhCN", "/contributions/game-data")).toBe(false);
    expect(maySwitchTo(member([{ lang: "enUS", capability: "regenerate" }]), "enUS", "/contributions/game-data")).toBe(true);

    // English's NPC directions are the global admin's, and English has no names to keep.
    expect(maySwitchTo(member([{ lang: "enUS", capability: "configure" }]), "enUS", "/npcs")).toBe(false);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "configure" }]), "zhCN", "/npcs")).toBe(true);
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "text" }]), "zhCN", "/contributions/names")).toBe(true);
    expect(maySwitchTo(member([{ lang: "enUS", capability: "text" }]), "enUS", "/contributions/names")).toBe(false);
    // An old address that redirects into /npcs, which asks more than a text maintainer holds.
    expect(maySwitchTo(member([{ lang: "zhCN", capability: "text" }]), "zhCN", "/contributions/npcs")).toBe(false);

    // No page they may open works in a language, so a visitor and a grantless member keep the list.
    expect(maySwitchTo(null, "jaJP", "/reports/quests")).toBe(true);
    expect(maySwitchTo(member([]), "jaJP", "/reports/quests")).toBe(true);
    // The explorers read any language's takes for everybody, so they narrow nothing.
    expect(maySwitchTo(chinese, "jaJP", "/quests")).toBe(true);
    expect(maySwitchTo(chinese, "jaJP", "/")).toBe(true);
  });

  it("still narrows for a site admin, who opens most pages holding no grant anywhere", () => {
    const admin = { role: "admin", grants: [] };
    expect(maySwitchTo(admin, "zhCN", "/activity")).toBe(true);
    expect(maySwitchTo(admin, "enUS", "/npcs")).toBe(true);
    // The page's own refusal is the language's, not a capability: English has no names to keep.
    expect(maySwitchTo(admin, "enUS", "/contributions/names")).toBe(false);
    expect(maySwitchTo(admin, "zhCN", "/contributions/names")).toBe(true);
  });

  it("keeps a language no client runs in out of the names page, whoever is asking", () => {
    registerLanguages([{ code: "jaJP", name: "Japanese", native: "日本語", bcp47: "ja-JP", provider: "ja", client: false }]);
    try {
      const text = member([{ lang: "jaJP", capability: "text" }]);
      expect(maySwitchTo(text, "jaJP", "/contributions/names")).toBe(false);
      // The rest of that language's pages are open to whoever holds the capability there.
      expect(maySwitchTo(text, "jaJP", "/contributions/quests")).toBe(true);
      expect(maySwitchTo({ role: "admin", grants: [] }, "jaJP", "/contributions/names")).toBe(false);
    } finally {
      registerLanguages([]);
    }
  });

  it("draws no site-header switch over an admin page's own", () => {
    expect(siteSwitchHidden("/admin")).toBe(true);
    expect(siteSwitchHidden("/admin/packs")).toBe(true);
    expect(siteSwitchHidden("/admin/team-releases")).toBe(true);
    // The review pages have no switch of their own, so the header's is the one they get.
    expect(siteSwitchHidden("/contributions/quests")).toBe(false);
    expect(siteSwitchHidden("/reports/quests")).toBe(false);
    // Not a sibling of /admin that a prefix check would swallow.
    expect(siteSwitchHidden("/administrate")).toBe(false);
  });
});

describe("canGrant text", () => {
  const lead = { role: "member" as const, grants: [{ lang: "xqAA", capability: "admin" as const }] };

  it("lets the admin of a textByTeam language appoint text there only", () => {
    expect(canGrant(lead, "text", "xqAA", true)).toBe(true);
    expect(canGrant(lead, "text", "xqAA", false)).toBe(false);
    expect(canGrant(lead, "text", "deDE", true)).toBe(false);
  });

  it("always lets a site admin", () => {
    const owner = { role: "admin" as const, grants: [] };
    expect(canGrant(owner, "text", "xqAA", true)).toBe(true);
    expect(canGrant(owner, "text", "xqAA", false)).toBe(true);
  });

  it("lets an admin of any team of the language appoint text, where its teams do", () => {
    const admin = { role: "member" as const, grants: [{ lang: "xqAA", capability: "admin" as const }] };
    expect(canGrant(admin, "text", "xqAA", true)).toBe(true);
    expect(canGrant(admin, "text", "xqAA", false)).toBe(false);
    expect(canGrant(admin, "text", "xqBB", true)).toBe(false);
  });
});
