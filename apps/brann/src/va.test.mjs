import assert from "node:assert/strict";
import { test } from "node:test";

import { COMMANDS, PARENT, groupLanguages, ledLanguages, manageable, wantsParent } from "./va.mjs";

test("a lead role names its language, whatever its case", () => {
  assert.deepEqual(ledLanguages(["va-lead-de", "VA-Lead-fr", "va-en", "moderator"]), ["de", "fr"]);
});

test("a group role is va-<lang>, and neither a lead role nor the parent is one", () => {
  assert.deepEqual(groupLanguages(["va-de", "va-lead-fr", "va", "va-pt-br", "Moderator"]), ["de", "pt-br"]);
});

test("a role named plain va-lead is neither a group nor a voice actor's role", () => {
  assert.deepEqual(groupLanguages(["va-lead", "va-de"]), ["de"]);
  assert.equal(wantsParent(["va-lead"]), false);
});

test("a lead manages only languages that have a group role", () => {
  const guild = ["va-de", "va-lead-de", "va-lead-fr", "va-en"];
  assert.deepEqual(manageable({ guild, held: ["va-lead-de", "va-lead-fr"], admin: false }), ["de"]);
});

test("a member who leads nothing manages nothing, and holding a group role is not leading it", () => {
  const guild = ["va-de", "va-lead-de"];
  assert.deepEqual(manageable({ guild, held: ["va-de"], admin: false }), []);
});

test("an admin manages every language", () => {
  const guild = ["va-de", "va-lead-de", "va-en", "va-lead-en"];
  assert.deepEqual(manageable({ guild, held: [], admin: true }), ["de", "en"]);
});

test("the parent role goes to whoever holds a group or lead role, and only them", () => {
  assert.equal(wantsParent(["va-de"]), true);
  assert.equal(wantsParent(["va-lead-fr"]), true);
  assert.equal(wantsParent([PARENT]), false);
  assert.equal(wantsParent(["moderator", "vanilla"]), false);
});

test("the commands are /va and the user menu entry, both only in a server", () => {
  const va = COMMANDS.find((c) => c.name === "va");
  assert.deepEqual(va.options.map((o) => o.name), ["add", "remove", "list", "lead", "unlead"]);
  const menu = COMMANDS.find((c) => c.type === 2);
  assert.equal(menu.name, "Add to my VA group");
  for (const command of COMMANDS) assert.deepEqual(command.contexts, [0]);
});
