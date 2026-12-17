// Voice actor groups: va-<lang> and its leads' va-lead-<lang>, found by name so a new language needs
// no change here. Leads hold no Manage Roles: Discord orders roles in one line, so a lead able to
// assign roles could assign every other language's roles below their own.

import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ComponentType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  userMention,
} from "discord.js";

export const PARENT = "va";
// A role named plain va-lead, tagging every lead, is not a language called "lead".
const GROUP = /^va-(?!lead(?:-|$))(.+)$/;
const LEAD = /^va-lead-(.+)$/;
const SELECT = "brann:va";
const MENU = "Add to my VA group";

const languagesOf = (pattern, names) =>
  [...new Set(names.map((n) => n.toLowerCase().match(pattern)?.[1]).filter(Boolean))].sort();

export const ledLanguages = (names) => languagesOf(LEAD, names);

export const groupLanguages = (names) => languagesOf(GROUP, names);

/** The languages a member may manage: every group for an admin, else the groups they lead. */
export function manageable({ guild, held, admin }) {
  const groups = groupLanguages(guild);
  if (admin) return groups;
  return ledLanguages(held).filter((lang) => groups.includes(lang));
}

export const wantsParent = (names) => names.map((n) => n.toLowerCase()).some((n) => GROUP.test(n) || LEAD.test(n));

const SUBCOMMAND = ApplicationCommandOptionType.Subcommand;
const IN_SERVER = InteractionContextType.Guild;

const who = (description) => ({ type: ApplicationCommandOptionType.User, name: "user", description, required: true });
const language = (required) => ({
  type: ApplicationCommandOptionType.String,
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
  { type: ApplicationCommandType.User, name: MENU, contexts: [IN_SERVER] },
];

const isAdmin = (member) => member.permissions.has(PermissionFlagsBits.Administrator);
const roleNamed = (guild, name) => guild.roles.cache.find((r) => r.name.toLowerCase() === name);
const namesOf = (roles) => roles.cache.map((r) => r.name);
const ADMIN_ONLY = new Set(["lead", "unlead"]);

function scopeOf(member, action) {
  const admin = isAdmin(member);
  if (ADMIN_ONLY.has(action) && !admin) return [];
  return manageable({ guild: namesOf(member.guild.roles), held: namesOf(member.roles), admin });
}

/** The caller must already be allowed to manage `lang`. Returns the reply. */
async function perform(interaction, action, lang, targetId) {
  const guild = interaction.guild;
  const group = roleNamed(guild, `va-${lang}`);
  const lead = roleNamed(guild, `va-lead-${lang}`);
  const by = `/va ${action} by ${interaction.user.username}`;

  if (action === "list") {
    const members = [...group.members.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
    if (!members.length) return `Nobody is in ${group.name} yet.`;
    const lines = members.map((m) => `- ${userMention(m.id)}${lead && m.roles.cache.has(lead.id) ? " (lead)" : ""}`);
    return `${group.name}, ${members.length}:\n${lines.join("\n")}`.slice(0, 2000);
  }

  const target = await guild.members.fetch(targetId).catch(() => null);
  if (!target) return "That person is not in this server.";
  if (target.user.bot) return "Bots don't join voice actor groups.";

  if (action === "add") {
    if (target.roles.cache.has(group.id)) return `${userMention(target.id)} is already in ${group.name}.`;
    await target.roles.add(group, by);
    return `Added ${userMention(target.id)} to ${group.name}.`;
  }
  if (action === "remove") {
    if (!target.roles.cache.has(group.id)) return `${userMention(target.id)} is not in ${group.name}.`;
    const isLead = !!lead && target.roles.cache.has(lead.id);
    // Leads of one language are peers: only an admin takes one out of the group.
    if (isLead && !isAdmin(interaction.member)) {
      return `${userMention(target.id)} leads ${lang}. Only an admin can remove a lead.`;
    }
    // Leading is read from the lead role alone, so a lead left without the group would still manage it.
    await target.roles.remove(isLead ? [group, lead] : group, by);
    return `Removed ${userMention(target.id)} from ${group.name}${isLead ? ` and as lead of ${lang}` : ""}.`;
  }
  if (!lead) return `There is no role va-lead-${lang}. Create it first.`;
  if (action === "lead") {
    await target.roles.add([lead, group], by);
    return `${userMention(target.id)} now leads ${lang}.`;
  }
  if (!target.roles.cache.has(lead.id)) return `${userMention(target.id)} does not lead ${lang}.`;
  await target.roles.remove(lead, by);
  return `${userMention(target.id)} no longer leads ${lang}. They stay in ${group.name}.`;
}

/** The reply to a request, or a dropdown of languages when the caller leads several. */
async function respond(interaction, action, targetId, typed) {
  const lang = typed?.toLowerCase();
  const scope = scopeOf(interaction.member, action);
  if (!scope.length) {
    return { content: ADMIN_ONLY.has(action) ? "Only an admin can do this." : "Only a voice actor lead can do this." };
  }
  if (lang && !scope.includes(lang)) return { content: `You can't manage ${typed}.` };
  const chosen = lang ?? (scope.length === 1 ? scope[0] : null);
  if (chosen) {
    try {
      return { content: await perform(interaction, action, chosen, targetId) };
    } catch (error) {
      console.error(`brann: /va ${action} ${chosen}: ${error.message}`);
      // The role is above Brann's highest role, or he lacks Manage Roles.
      if (error.code === RESTJSONErrorCodes.MissingPermissions) return { content: "I can't change that role. My own role must be above it, with Manage Roles." };
      return { content: "That didn't work. Try again, or ask an admin." };
    }
  }
  return {
    content: "Which language?",
    components: [{
      type: ComponentType.ActionRow,
      components: [{
        type: ComponentType.StringSelect,
        custom_id: `${SELECT}:${action}:${targetId ?? "-"}`,
        placeholder: "Language",
        options: scope.slice(0, 25).map((l) => ({ label: `va-${l}`, value: l })),
      }],
    }],
  };
}

// Every reply but the dropdown clears it, so a chosen language does not stay pickable.
const quiet = (reply) => ({ components: [], ...reply, allowedMentions: { parse: [] } });

/** False when the interaction is not /va's. */
export async function onVaInteraction(interaction) {
  // An uncached member is the API's raw object, without permissions or roles to read.
  if (!interaction.inCachedGuild()) return false;
  if (interaction.isAutocomplete() && interaction.commandName === "va") {
    const typed = String(interaction.options.getFocused()).toLowerCase();
    const scope = scopeOf(interaction.member, interaction.options.getSubcommand());
    await interaction.respond(scope.filter((l) => l.includes(typed)).slice(0, 25).map((l) => ({ name: `va-${l}`, value: l })));
    return true;
  }
  const slash = interaction.isChatInputCommand() && interaction.commandName === "va";
  if (slash || (interaction.isUserContextMenuCommand() && interaction.commandName === MENU)) {
    // Discord drops an interaction not answered within 3 seconds, and rate-limited role changes
    // can take longer: the change would land while the lead sees "did not respond".
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reply = slash
      ? await respond(interaction, interaction.options.getSubcommand(), interaction.options.getUser("user")?.id, interaction.options.getString("language"))
      : await respond(interaction, "add", interaction.targetId, null);
    await interaction.editReply(quiet(reply));
    return true;
  }
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith(`${SELECT}:`)) {
    await interaction.deferUpdate();
    const [, , action, target] = interaction.customId.split(":");
    const reply = await respond(interaction, action, target === "-" ? undefined : target, interaction.values[0]);
    await interaction.editReply(quiet(reply));
    return true;
  }
  return false;
}

export async function syncParent(member) {
  const parent = roleNamed(member.guild, PARENT);
  if (!parent || member.user.bot) return;
  const wants = wantsParent(namesOf(member.roles));
  const has = member.roles.cache.has(parent.id);
  try {
    if (wants && !has) await member.roles.add(parent, "holds a va- role");
    else if (!wants && has) await member.roles.remove(parent, "holds no va- role");
  } catch (error) {
    console.error(`brann: va role for ${member.user.username}: ${error.message}`);
  }
}

// Syncing everyone at startup: roles changed while he was down would otherwise wait for the
// member's next role change.
export async function startVa(guild) {
  // A server that refuses the commands still gets its parent roles synced.
  await guild.commands.set(COMMANDS).catch((error) => console.error(`brann: /va commands in ${guild.name}: ${error.message}`));
  const members = await guild.members.fetch();
  for (const member of members.values()) {
    await syncParent(member);
  }
}
