import { describe, expect, it } from "vitest";

import { allLangs } from "./lang";
import {
  can,
  administersText,
  canGrant,
  langsWhere,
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

describe("team kind", () => {
  const vaAdmin = { role: null, grants: [{ lang: "enUS", capability: "admin" as const, teamKind: "va" as const }] };
  const aiAdmin = { role: null, grants: [{ lang: "enUS", capability: "admin" as const, teamKind: "ai" as const }] };

  it("keeps regenerate and configure from a voice actor team's admin", () => {
    expect(can(vaAdmin, "regenerate", "enUS")).toBe(false);
    expect(can(vaAdmin, "configure", "enUS")).toBe(false);
    for (const capability of ["record", "ignore", "edit"] as const) expect(can(vaAdmin, capability, "enUS")).toBe(true);
    expect(can(aiAdmin, "regenerate", "enUS")).toBe(true);
  });

  it("refuses to grant them in a voice actor team, to a site admin too", () => {
    const lead = { role: null, grants: [{ lang: "enUS", capability: "admin" as const }] };
    const site = { role: "admin", grants: [] };
    for (const viewer of [lead, site]) {
      expect(canGrant(viewer, "regenerate", "enUS", false, "va")).toBe(false);
      expect(canGrant(viewer, "configure", "enUS", false, "va")).toBe(false);
      expect(canGrant(viewer, "record", "enUS", false, "va")).toBe(true);
      expect(canGrant(viewer, "regenerate", "enUS", false)).toBe(true);
    }
  });

  it("keeps text maintainers from a voice actor team's admin, where the language's teams appoint them", () => {
    expect(administersText(vaAdmin, "enUS")).toBe(false);
    expect(canGrant(vaAdmin, "text", "enUS", true, "va")).toBe(false);
    expect(administersText(aiAdmin, "enUS")).toBe(true);
    expect(canGrant(aiAdmin, "text", "enUS", true)).toBe(true);
    expect(administersText({ role: "admin", grants: [] }, "enUS")).toBe(true);
  });
});
