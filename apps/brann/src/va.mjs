// Voice actor groups. Each language has a group role, va-<lang>, and a lead role, va-lead-<lang>.
// Leads add and remove their group's members through Brann with /va, and hold no Manage Roles
// themselves: Discord orders roles in one line, so a lead able to assign roles could assign every
// other language's roles below their own.
//
// Roles are found by name, so a new language is two new roles and no change here. Brann also
// keeps the role `va` on everyone who holds a va-* role, so all voice actors can be pinged at once.

import { MessageFlags, PermissionFlagsBits } from "discord.js";

export const PARENT = "va";
// A role named plain va-lead, tagging every lead, is not a language called "lead".
const GROUP = /^va-(?!lead(?:-|$))(.+)$/;
const LEAD = /^va-lead-(.+)$/;
const SELECT = "brann:va";

const languagesOf = (pattern, names) =>
  [...new Set(names.map((n) => n.toLowerCase().match(pattern)?.[1]).filter(Boolean))].sort();

/** The languages whose lead roles are among `names`. */
export const ledLanguages = (names) => languagesOf(LEAD, names);

/** The languages whose group roles are among `names`. */
export const groupLanguages = (names) => languagesOf(GROUP, names);

/** The languages a member may manage: every group for an admin, else the groups they lead. */
export function manageable({ guild, held, admin }) {
  const groups = groupLanguages(guild);
  if (admin) return groups;
  return ledLanguages(held).filter((lang) => groups.includes(lang));
}

/** Whether a member holding roles `names` should hold the parent role. */
export const wantsParent = (names) => names.some((n) => GROUP.test(n.toLowerCase()) || LEAD.test(n.toLowerCase()));

const SUBCOMMAND = 1;
const STRING = 3;
const USER = 6;
const USER_MENU = 2;
const IN_SERVER = 0;

const who = (description) => ({ type: USER, name: "user", description, required: true });
const language = (required) => ({
  type: STRING,
  name: "language",
  description: "The group's language, as in its role va-<language>",
  required,
  autocomplete: true,
});

export const COMMANDS = [
  {
    name: "va",
    description: "Manage your language's voice actor group",
    contexts: [IN_SERVER],
    options: [
      { type: SUBCOMMAND, name: "add", description: "Add someone to your voice actor group", options: [who("Who to add"), language(false)] },
      { type: SUBCOMMAND, name: "remove", description: "Remove someone from your voice actor group", options: [who("Who to remove"), language(false)] },
      { type: SUBCOMMAND, name: "list", description: "Show who is in your voice actor group", options: [language(false)] },
      { type: SUBCOMMAND, name: "lead", description: "Make someone a language's lead (admins only)", options: [who("The new lead"), language(true)] },
      { type: SUBCOMMAND, name: "unlead", description: "Take a language's lead role away (admins only)", options: [who("The lead"), language(true)] },
    ],
  },
  { type: USER_MENU, name: "Add to my VA group", contexts: [IN_SERVER] },
];

const isAdmin = (member) => member.permissions.has(PermissionFlagsBits.Administrator);
const roleNamed = (guild, name) => guild.roles.cache.find((r) => r.name.toLowerCase() === name);
const namesOf = (roles) => roles.cache.map((r) => r.name);
const mention = (id) => `<@${id}>`;
const ADMIN_ONLY = new Set(["lead", "unlead"]);

function scopeOf(member, action) {
  const admin = isAdmin(member);
  const guild = namesOf(member.guild.roles);
  if (ADMIN_ONLY.has(action)) return admin ? groupLanguages(guild) : [];
  return manageable({ guild, held: namesOf(member.roles), admin });
}

/** One change or listing, already checked against the caller's scope. Returns the reply. */
async function perform(interaction, action, lang, targetId) {
  const guild = interaction.guild;
  const group = roleNamed(guild, `va-${lang}`);
  const lead = roleNamed(guild, `va-lead-${lang}`);
  const by = `/va ${action} by ${interaction.user.username}`;

  if (action === "list") {
    const members = [...group.members.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
    if (!members.length) return `Nobody is in ${group.name} yet.`;
    const lines = members.map((m) => `- ${mention(m.id)}${lead?.members.has(m.id) ? " (lead)" : ""}`);
    return `${group.name}, ${members.length}:\n${lines.join("\n")}`.slice(0, 2000);
  }

  const target = await guild.members.fetch(targetId).catch(() => null);
  if (!target) return "That person is not in this server.";
  if (target.user.bot) return "Bots don't join voice actor groups.";

  if (action === "add") {
    if (target.roles.cache.has(group.id)) return `${mention(target.id)} is already in ${group.name}.`;
    await target.roles.add(group, by);
    return `Added ${mention(target.id)} to ${group.name}.`;
  }
  if (action === "remove") {
    if (!target.roles.cache.has(group.id)) return `${mention(target.id)} is not in ${group.name}.`;
    const isLead = !!lead && target.roles.cache.has(lead.id);
    // Leads of one language are peers: only an admin takes one out of the group.
    if (isLead && !isAdmin(interaction.member)) {
      return `${mention(target.id)} leads ${lang}. Only an admin can remove a lead.`;
    }
    // Leading is read from the lead role alone, so a lead left without the group would still manage it.
    await target.roles.remove(isLead ? [group, lead] : group, by);
    return `Removed ${mention(target.id)} from ${group.name}${isLead ? ` and as lead of ${lang}` : ""}.`;
  }
  if (!lead) return `There is no role va-lead-${lang}. Create it first.`;
  if (action === "lead") {
    await target.roles.add([lead, group], by);
    return `${mention(target.id)} now leads ${lang}.`;
  }
  if (!target.roles.cache.has(lead.id)) return `${mention(target.id)} does not lead ${lang}.`;
  await target.roles.remove(lead, by);
  return `${mention(target.id)} no longer leads ${lang}. They stay in ${group.name}.`;
}

/** The reply to a request, or a dropdown of languages when the caller leads several. */
async function respond(interaction, action, targetId, lang) {
  const scope = scopeOf(interaction.member, action);
  if (!scope.length) {
    return { content: ADMIN_ONLY.has(action) ? "Only an admin can do this." : "Only a voice actor lead can do this." };
  }
  if (lang && !scope.includes(lang.toLowerCase())) return { content: `You can't manage ${lang}.` };
  const chosen = lang?.toLowerCase() ?? (scope.length === 1 ? scope[0] : null);
  if (chosen) {
    try {
      return { content: await perform(interaction, action, chosen, targetId), components: [] };
    } catch (error) {
      console.error(`brann: /va ${action} ${chosen}: ${error.message}`);
      // 50013: the role is above Brann's highest role, or he lacks Manage Roles.
      if (error.code === 50013) return { content: "I can't change that role. My own role must be above it, with Manage Roles." };
      return { content: "That didn't work. Try again, or ask an admin." };
    }
  }
  return {
    content: "Which language?",
    components: [{
      type: 1,
      components: [{
        type: 3,
        custom_id: `${SELECT}:${action}:${targetId ?? "-"}`,
        placeholder: "Language",
        options: scope.slice(0, 25).map((l) => ({ label: `va-${l}`, value: l })),
      }],
    }],
  };
}

const quiet = (reply) => ({ ...reply, allowedMentions: { parse: [] } });

/** Handles a /va command, the user menu entry, its dropdown or its autocomplete. False if not ours. */
export async function onVaInteraction(interaction) {
  // An uncached member is the API's raw object, without permissions or roles to read.
  if (!interaction.inCachedGuild()) return false;
  if (interaction.isAutocomplete() && interaction.commandName === "va") {
    const typed = String(interaction.options.getFocused()).toLowerCase();
    const scope = scopeOf(interaction.member, interaction.options.getSubcommand());
    await interaction.respond(scope.filter((l) => l.includes(typed)).slice(0, 25).map((l) => ({ name: `va-${l}`, value: l })));
    return true;
  }
  if (interaction.isChatInputCommand() && interaction.commandName === "va") {
    // Discord drops an interaction not answered within 3 seconds, and rate-limited role changes
    // can take longer: the change would land while the lead sees "did not respond".
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const action = interaction.options.getSubcommand();
    const reply = await respond(interaction, action, interaction.options.getUser("user")?.id, interaction.options.getString("language"));
    await interaction.editReply(quiet(reply));
    return true;
  }
  if (interaction.isUserContextMenuCommand() && interaction.commandName === COMMANDS[1].name) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(quiet(await respond(interaction, "add", interaction.targetId, null)));
    return true;
  }
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith(`${SELECT}:`)) {
    await interaction.deferUpdate();
    const [, , action, target] = interaction.customId.split(":");
    const reply = await respond(interaction, action, target === "-" ? undefined : target, interaction.values[0]);
    await interaction.editReply(quiet({ components: [], ...reply }));
    return true;
  }
  return false;
}

/** Gives or takes the parent role so it matches the member's va-* roles. */
export async function syncParent(member) {
  const parent = roleNamed(member.guild, PARENT);
  if (!parent || member.user.bot) return;
  const wants = wantsParent(namesOf(member.roles));
  const has = member.roles.cache.has(parent.id);
  if (wants && !has) await member.roles.add(parent, "holds a va- role");
  else if (!wants && has) await member.roles.remove(parent, "holds no va- role");
}

/**
 * Registers the commands in a server and brings everyone's parent role up to date. Roles changed
 * while he was down would otherwise wait for the member's next role change.
 */
export async function startVa(guild) {
  // A server that refuses the commands still gets its parent roles synced.
  await guild.commands.set(COMMANDS).catch((error) => console.error(`brann: /va commands in ${guild.name}: ${error.message}`));
  const members = await guild.members.fetch();
  for (const member of members.values()) {
    await syncParent(member).catch((error) => console.error(`brann: va role for ${member.user.username}: ${error.message}`));
  }
}
