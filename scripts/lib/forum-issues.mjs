#!/usr/bin/env node
// Discord and the GitHub issues: each post in the forum #bugs becomes an issue, and so
// does any message a moderator reacts to with 🐛 in another channel, with the messages just before
// it. When the issue is closed, the post or message is told.
//
// Brann (apps/brann) calls `file`, `reactions` and `reaction` on Discord's events, and sweeps with
// the first two at startup and hourly. The closed issue is reported by
// .github/workflows/forum-issues.yaml. Each mode also runs by hand:
//
//   node scripts/lib/forum-issues.mjs file              file an issue for every post that has none
//   node scripts/lib/forum-issues.mjs reactions         file an issue for every 🐛 message that has none
//   node scripts/lib/forum-issues.mjs closed <number>   reply in the post or to the message of a closed
//                                                       issue, and tag a post
//
// `reactions` looks at the last 100 messages of each channel. Which posts and messages have an
// issue is read off the issues themselves, whose footer links them, and off the bot's reply.
// Nothing is kept between runs, and a run that dies after filing but before replying files nothing
// twice. Two runs side by side can, so Brann queues his, and a manual run waits until he is stopped.
//
// A moderator is the server's owner, or a member with a role that may manage messages.
//
// Environment:
//   DISCORD_BOT_TOKEN   a bot in the server that can read the channels and their history, post in
//                       them and in the forum's threads, and manage the forum's threads (to set the
//                       Fixed and Not planned tags)
//   GITHUB_TOKEN        creates the issues and uploads their screenshots, which GitHub allows only
//                       to someone who can push to the repository
//   GITHUB_REPOSITORY   owner/repo
import { fileURLToPath } from "node:url";

import { discord, findChannel, isNamed } from "./language-post.mjs";

export const FORUM = "bugs";
// The forum's earlier names, still in the footers of the issues filed under them. Without them
// those posts look unfiled and every sweep files them again.
const OLD_FORUMS = ["bugs-forever-era", "bugs-and-ideas"];
export const isForum = (channel) => isNamed(channel, FORUM);
export const LABEL = "from-discord";
const FILED = "Logged on GitHub as";
const STATE_TAGS = ["Fixed", "Not planned"];
export const GUILD_FORUM = 15;
export const BUG = "🐛";
// The messages before a 🐛 one that go into its issue, so a conversation reads whole.
const CONTEXT = 4;
export const TEXT_CHANNELS = [0, 5, 10, 11, 12]; // text, announcement, and the three thread types
const ADMINISTRATOR = 1n << 3n;
const MANAGE_MESSAGES = 1n << 13n;

// Forum tag -> repository label. A tag with no label here files no label.
export const TAG_LABELS = {
  Bug: "bug",
  Idea: "feature request",
  Quests: "Addon / Spoken Quests",
  Gossip: "Addon / Spoken Quests",
  Places: "Addon / Spoken Zones",
  Readables: "Addon / Spoken Books",
  Settings: "Addon / Spoken Player",
};

// The footer's link only: a link inside the quoted post must not stand for the post.
const FOOTER_LINK = new RegExp(`in \\[#(?:${[FORUM, ...OLD_FORUMS].join("|")})\\]\\(https://discord\\.com/channels/(\\d+)/(\\d+)\\) on Discord`);

/** The forum thread an issue's footer links, or null. */
export function threadOf(body) {
  const m = (body ?? "").match(FOOTER_LINK);
  return m ? { guild: m[1], thread: m[2] } : null;
}

const MESSAGE_LINK = /Filed from \[[^\]]*\]\(https:\/\/discord\.com\/channels\/(\d+)\/(\d+)\/(\d+)\) on Discord/;

/** The message a 🐛 issue's footer links, or null. */
export function messageOf(body) {
  const m = (body ?? "").match(MESSAGE_LINK);
  return m ? { guild: m[1], channel: m[2], message: m[3] } : null;
}

/**
 * Whether a user is a moderator, by id, asking Discord once per user: a function to call as often
 * as needed in one run.
 */
export function moderatorLookup(api, guild) {
  const known = new Map();
  return async (userId) => {
    if (!known.has(userId)) {
      const member = await api("GET", `/guilds/${guild.id}/members/${userId}`).catch(() => null);
      known.set(userId, member !== null && isModerator(member, guild));
    }
    return known.get(userId);
  };
}

/** Whether a member may file a message with 🐛: the owner, or a role that manages messages. */
export function isModerator(member, guild) {
  if (member.user?.id === guild.owner_id) return true;
  const perms = guild.roles
    .filter((r) => r.id === guild.id || member.roles.includes(r.id))
    .reduce((all, r) => all | BigInt(r.permissions), 0n);
  return (perms & (ADMINISTRATOR | MANAGE_MESSAGES)) !== 0n;
}

// A post's @name and #123 would ping a GitHub user and link an unrelated issue.
function inert(text) {
  return text.replace(/@/g, "@​").replace(/#(\d)/g, "#​$1");
}

// What GitHub's upload endpoint takes. It refuses every other type, zip and text included.
const MEDIA = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};
const TEXT = ["txt", "log", "lua", "json", "toc", "md", "csv", "xml", "ini", "cfg", "yaml", "yml"];
// GitHub refuses a larger video on any plan, so it is not worth downloading.
const MAX_MEDIA = 100 * 1024 * 1024;
// GitHub refuses an issue body over 65536 characters, and the quoted messages need the rest.
const TEXT_ROOM = 40000;
// The bot files through one queue: a download that never ends would stop all filing.
const FILE_TIMEOUT = 2 * 60 * 1000;

async function download(attachment) {
  const res = await fetch(attachment.url, { signal: AbortSignal.timeout(FILE_TIMEOUT) });
  if (!res.ok) throw new Error(`Discord answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function fenced(name, text) {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const summary = inert(name).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<details><summary>${summary}</summary>\n\n${fence}\n${text.trimEnd()}\n${fence}\n\n</details>`;
}

/**
 * A message's attachments as Markdown paragraphs: screenshots and videos uploaded to GitHub, text
 * files quoted. Any other file, or one that fails to copy, is named with a link to the message,
 * since a link to the file itself expires within a day. `room` is what the issue's text files share.
 */
export async function attachmentsOf(gh, message, link, room = { left: TEXT_ROOM }) {
  const files = [];
  for (const attachment of message?.attachments ?? []) {
    const { filename, size } = attachment;
    const extension = filename.split(".").at(-1).toLowerCase();
    const type = MEDIA[extension];
    let copied = null;
    try {
      if (type && size <= MAX_MEDIA) {
        const url = await gh.upload(filename, type, await download(attachment));
        // GitHub shows a player for a video's bare address.
        copied = type.startsWith("video/") ? url : `![${inert(filename).replace(/[\\[\]]/g, "\\$&")}](${url})`;
      } else if (TEXT.includes(extension) && size <= room.left) {
        copied = fenced(filename, (await download(attachment)).toString("utf8"));
        room.left -= size;
      }
    } catch (error) {
      console.log(`warning: ${filename} not copied to GitHub: ${error.message}`);
    }
    files.push(copied ?? `\`${filename.replace(/`/g, "'")}\` is attached to [the Discord message](${link}).`);
  }
  return files;
}

export function labelsFor(tagNames) {
  return [...new Set([LABEL, ...tagNames.map((t) => TAG_LABELS[t]).filter(Boolean)])];
}

/**
 * The issue for a post: its title, the post's words quoted, its attachments (`attachmentsOf`), and
 * a footer linking back to it.
 */
export function issueFor({ guild, thread, starter, tagNames, files = [] }) {
  const text = inert((starter?.content ?? "").trim());
  const quoted = text ? text.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n") : "> (no text)";
  const author = starter ? starter.author.global_name ?? starter.author.username : "someone";
  const when = new Date(thread.thread_metadata?.create_timestamp ?? starter?.timestamp ?? Date.now()).toISOString();
  return {
    title: inert(thread.name),
    body: [
      "**Original report**",
      quoted,
      ...files.flatMap((markdown) => ["", markdown]),
      "",
      "---",
      `Posted by **${author}** in [#${FORUM}](https://discord.com/channels/${guild}/${thread.id}) on Discord · ${when}`,
    ].join("\n"),
    labels: labelsFor(tagNames),
  };
}

export const nameOf = (author) => author?.global_name ?? author?.username ?? "someone";

/**
 * The issue for a 🐛 message: its first line as the title, the message and the ones before it
 * (oldest first) quoted with who said them, and a footer linking the message. `files` holds each
 * message's attachments (`attachmentsOf`) by its id.
 */
export function messageIssueFor({ guild, channel, target, context, reactor, files = new Map() }) {
  const first = inert((target.content ?? "").trim().split("\n")[0]);
  const title = first ? (first.length > 90 ? `${first.slice(0, 87)}...` : first) : `Discord message in #${channel.name}`;
  const block = (m) => {
    const text = inert((m.content ?? "").trim());
    const quoted = text ? text.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n") : "> (no text)";
    return [`**${nameOf(m.author)}** · ${new Date(m.timestamp).toISOString()}`, quoted,
      ...(files.get(m.id) ?? []).flatMap((markdown) => ["", markdown])].join("\n");
  };
  return {
    title,
    body: [
      "**From Discord**",
      "",
      [...context, target].map(block).join("\n\n"),
      "",
      "---",
      `Filed from [#${channel.name}](https://discord.com/channels/${guild}/${channel.id}/${target.id}) on Discord by **${nameOf(reactor)}**`,
    ].join("\n"),
    labels: [LABEL],
  };
}

// CONTRIBUTOR is left out: one merged PR earns it, and a player who sent a fix does not speak for
// the project in Brann's voice.
const MAINTAINERS = ["OWNER", "MEMBER", "COLLABORATOR"];
const DISCORD_LIMIT = 2000;
// Brann posts the comment as his own, so a sign-off naming someone else misleads.
const SIGNATURE = /\n\s*[—–-]+\s*Claude\s*$/;

// An older comment is not about the close: a merged PR or a bare Close would relay a question
// asked weeks before, and a second close would repeat what explained the first.
const CLOSING_WINDOW = 10 * 60 * 1000;

// A comment written after the close is a conversation the post was not part of.
export function closingComment(issue, comments, reopenedAt = null) {
  const closed = Date.parse(issue.closed_at);
  const from = Math.max(closed - CLOSING_WINDOW, reopenedAt ? Date.parse(reopenedAt) : -Infinity);
  return comments
    .filter((c) => MAINTAINERS.includes(c.author_association) && c.user?.type !== "Bot")
    .filter((c) => Date.parse(c.created_at) >= from && Date.parse(c.created_at) <= closed)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .at(-1) ?? null;
}

// Discord does not link a bare #123, and allowed_mentions alone still shows @everyone as text that
// reads like a ping.
function forDiscord(text, issuesUrl) {
  return text.replace(/@/g, "@​").replace(/(^|[^\w&])#(\d+)\b/g, `$1[#$2](${issuesUrl}/$2)`);
}

/**
 * What the post is told when its issue closes, and the tag it gets. Only a maintainer's comment
 * knows where a fix ships or whether it was a Spoken bug at all, so the reply promises nothing else.
 */
export function closedReply(issue, { comments = [], duplicateOf = null, reopenedAt = null } = {}) {
  const url = issue.html_url;
  const [tag, header] = {
    not_planned: ["Not planned", `This one won't be done, I'm afraid. The issue says why: ${url}`],
    duplicate: [null, `This one is already tracked in another issue: ${duplicateOf ?? url}`],
  }[issue.state_reason] ?? ["Fixed", `This was closed as done: ${url}`];
  const said = closingComment(issue, comments, reopenedAt)?.body?.replace(SIGNATURE, "").trim();
  if (!said) return { tag, content: header };
  const issues = url.replace(/\/\d+$/, "");
  const content = `${header}\n${forDiscord(said, issues).split("\n").map((line) => `> ${line}`).join("\n")}`;
  return { tag, content: content.length > DISCORD_LIMIT ? `${content.slice(0, DISCORD_LIMIT - 1).trimEnd()}…` : content };
}

export function github(token, repo) {
  const gh = async (method, path, body) => {
    const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  gh.repo = repo;
  gh.graphql = async (query, variables) => {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`GitHub GraphQL: ${res.status} ${await res.text()}`);
    return (await res.json()).data;
  };
  let repositoryId;
  /** Uploads an image or a video, as `gh issue create --attach` does, and returns its address. */
  gh.upload = async (name, type, bytes) => {
    repositoryId ??= (await gh("GET", "")).id;
    const query = new URLSearchParams({ name, content_type: type, repository_id: repositoryId });
    const res = await fetch(`https://uploads.github.com/user-attachments/assets?${query}`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
      },
      body: bytes,
      signal: AbortSignal.timeout(FILE_TIMEOUT),
    });
    // The endpoint answers 404, not 403, to a token that may not upload.
    if (res.status === 404) throw new Error("GitHub upload: 404, the token cannot write to the repository");
    if (!res.ok) throw new Error(`GitHub upload: ${res.status} ${await res.text()}`);
    const { url } = await res.json();
    if (!url) throw new Error("GitHub upload: no address in the answer");
    return url;
  };
  return gh;
}

// REST does not say which issue a duplicate duplicates; the close event in GraphQL does.
async function closeEvents(gh, number) {
  const [owner, name] = gh.repo.split("/");
  const data = await gh.graphql(`query($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) { issue(number: $number) {
          closed: timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) { nodes { ... on ClosedEvent {
            duplicateOf { ... on Issue { url } ... on PullRequest { url } } } } }
          reopened: timelineItems(last: 1, itemTypes: [REOPENED_EVENT]) { nodes { ... on ReopenedEvent {
            createdAt } } } } } }`, { owner, name, number: Number(number) });
  const issue = data?.repository?.issue;
  return {
    duplicateOf: issue?.closed?.nodes?.[0]?.duplicateOf?.url ?? null,
    reopenedAt: issue?.reopened?.nodes?.[0]?.createdAt ?? null,
  };
}

// `since` filters on the last edit, which is never before the comment was written.
async function closingComments(gh, issue) {
  const since = new Date(Date.parse(issue.closed_at) - CLOSING_WINDOW).toISOString();
  const all = [];
  for (let page = 1; ; page++) {
    const batch = await gh("GET", `/issues/${issue.number}/comments?since=${since}&per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

/** The forum posts and the messages that already have an issue, by id. */
async function filed(gh) {
  const threads = new Set();
  const messages = new Set();
  for (let page = 1; ; page++) {
    const batch = await gh("GET", `/issues?labels=${encodeURIComponent(LABEL)}&state=all&per_page=100&page=${page}`);
    for (const issue of batch) {
      const post = threadOf(issue.body);
      if (post) threads.add(post.thread);
      const message = messageOf(issue.body);
      if (message) messages.add(message.message);
    }
    if (batch.length < 100) return { threads, messages };
  }
}

export async function file(api, gh) {
  const forum = await findChannel(api, isForum);
  if (forum?.type !== GUILD_FORUM) {
    console.log(`skipped: no #${FORUM} forum`);
    return;
  }
  const tagName = Object.fromEntries((forum.available_tags ?? []).map((t) => [t.id, t.name]));
  const { threads } = await api("GET", `/guilds/${forum.guild_id}/threads/active`);
  const done = (await filed(gh)).threads;
  for (const thread of threads.filter((t) => t.parent_id === forum.id && !done.has(t.id))) {
    // A forum post's first message has the thread's id. It is gone if its author deleted it.
    const starter = await api("GET", `/channels/${thread.id}/messages/${thread.id}`).catch(() => null);
    if (starter?.author.bot) continue;
    // An issue that lost its label, or was moved or deleted, is not in `filed`; the post's
    // reply still says it was filed.
    const replies = await api("GET", `/channels/${thread.id}/messages?limit=50`);
    if (replies.some((m) => m.author.bot && m.content.startsWith(FILED))) continue;
    const tagNames = (thread.applied_tags ?? []).map((id) => tagName[id]).filter(Boolean);
    const files = await attachmentsOf(gh, starter, `https://discord.com/channels/${forum.guild_id}/${thread.id}`);
    const issue = await gh("POST", "/issues", issueFor({ guild: forum.guild_id, thread, starter, tagNames, files }));
    await api("POST", `/channels/${thread.id}/messages`, {
      content: `${FILED} #${issue.number}: ${issue.html_url}\nI'll post here when it's fixed.`,
      allowed_mentions: { parse: [] },
      flags: 4, // SUPPRESS_EMBEDS
    });
    console.log(`#${FORUM} "${thread.name}" -> issue #${issue.number}`);
  }
}

/**
 * What filing a 🐛 message needs to know about the server, looked up once per sweep: the forum
 * (whose posts `file` handles), the guild, who is a moderator, and which messages are filed.
 */
async function reactionContext(api, gh) {
  const forum = await findChannel(api, isForum);
  const guildId = forum?.guild_id;
  if (!guildId) return null;
  const guild = await api("GET", `/guilds/${guildId}`);
  const done = (await filed(gh)).messages;
  return { forum, guildId, done, moderator: moderatorLookup(api, guild) };
}

/**
 * Files `target` if a moderator marked it with 🐛 and it has no issue yet. `recent` is the
 * channel's messages newest first, `target` among them, with the bot's replies after it and the
 * messages before it that go into the issue.
 */
async function fileMarked(api, gh, ctx, channel, target, recent) {
  if (ctx.done.has(target.id) || !target.reactions?.some((r) => r.emoji.name === BUG)) return;
  const replied = recent.some((m) => m.author.bot && m.message_reference?.message_id === target.id
    && m.content.startsWith(FILED));
  if (replied) return;
  const users = await api("GET", `/channels/${channel.id}/messages/${target.id}/reactions/${encodeURIComponent(BUG)}?limit=100`);
  let reactor = null;
  for (const user of users) {
    if (await ctx.moderator(user.id)) {
      reactor = user;
      break;
    }
  }
  if (!reactor) return;
  const at = recent.indexOf(target);
  const context = recent.slice(at + 1, at + 1 + CONTEXT).filter((m) => !m.author.bot).reverse();
  const files = new Map();
  const room = { left: TEXT_ROOM };
  // The marked message first, so an older one's log cannot take the room its own needs.
  for (const message of [target, ...context]) {
    const link = `https://discord.com/channels/${ctx.guildId}/${channel.id}/${message.id}`;
    files.set(message.id, await attachmentsOf(gh, message, link, room));
  }
  const issue = await gh("POST", "/issues", messageIssueFor({ guild: ctx.guildId, channel, target, context, reactor, files }));
  ctx.done.add(target.id);
  await api("POST", `/channels/${channel.id}/messages`, {
    content: `${FILED} #${issue.number}: ${issue.html_url}`,
    message_reference: { message_id: target.id, fail_if_not_exists: false },
    allowed_mentions: { parse: [], replied_user: false },
    flags: 4, // SUPPRESS_EMBEDS
  });
  console.log(`#${channel.name} message ${target.id} -> issue #${issue.number}`);
}

export async function reactions(api, gh) {
  const ctx = await reactionContext(api, gh);
  if (!ctx) {
    console.log(`skipped: no #${FORUM} forum, so no server`);
    return;
  }
  const channels = await api("GET", `/guilds/${ctx.guildId}/channels`);
  const { threads } = await api("GET", `/guilds/${ctx.guildId}/threads/active`);
  // The forum's own posts are filed by `file`.
  const readable = [...channels, ...threads].filter((c) => TEXT_CHANNELS.includes(c.type) && c.parent_id !== ctx.forum.id);
  for (const channel of readable) {
    // A channel the bot may not read is skipped.
    const recent = await api("GET", `/channels/${channel.id}/messages?limit=100`).catch(() => null);
    if (!recent) continue;
    for (const target of recent) await fileMarked(api, gh, ctx, channel, target, recent);
  }
}

/** Files one message a 🐛 was just added to: what the bot does on the reaction's event. */
export async function reaction(api, gh, channelId, messageId) {
  const ctx = await reactionContext(api, gh);
  if (!ctx) return;
  const channel = await api("GET", `/channels/${channelId}`);
  if (!TEXT_CHANNELS.includes(channel.type) || channel.parent_id === ctx.forum.id) return;
  if (ctx.done.has(messageId)) return;
  // Both lists come newest first, so this is the order `reactions` reads a channel in.
  const [target, after, before] = await Promise.all([
    api("GET", `/channels/${channelId}/messages/${messageId}`),
    api("GET", `/channels/${channelId}/messages?after=${messageId}&limit=50`),
    api("GET", `/channels/${channelId}/messages?before=${messageId}&limit=${CONTEXT}`),
  ]);
  const newestFirst = (a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1);
  await fileMarked(api, gh, ctx, channel, target, [...after.sort(newestFirst), target, ...before.sort(newestFirst)]);
}

async function replyFor(gh, issue) {
  const [comments, events] = await Promise.all([
    closingComments(gh, issue),
    // Without them, the reply links the issue itself and the window alone bounds the comment.
    closeEvents(gh, issue.number).catch((error) => {
      console.log(`warning: issue #${issue.number}'s close events: ${error.message}`);
      return {};
    }),
  ]);
  return closedReply(issue, { comments, ...events });
}

async function closed(api, gh, number) {
  const issue = await gh("GET", `/issues/${number}`);
  // A run that waited in the queue while the issue was reopened has nothing to say.
  if (issue.state !== "closed") {
    console.log(`skipped: issue #${number} is open again`);
    return;
  }
  const link = threadOf(issue.body);
  const message = messageOf(issue.body);
  if (!link && message) {
    // A 🐛 message gets the same words as a post, as a reply, and no tag.
    await api("POST", `/channels/${message.channel}/messages`, {
      content: (await replyFor(gh, issue)).content,
      message_reference: { message_id: message.message, fail_if_not_exists: false },
      allowed_mentions: { parse: [], replied_user: false },
      flags: 4, // SUPPRESS_EMBEDS
    });
    console.log(`issue #${number} closed: told message ${message.message}`);
    return;
  }
  if (!link) {
    console.log(`skipped: issue #${number} links no forum post or message`);
    return;
  }
  const thread = await api("GET", `/channels/${link.thread}`).catch(() => null);
  const forum = thread && await api("GET", `/channels/${thread.parent_id}`);
  if (!forum || !isForum(forum)) {
    console.log(`skipped: issue #${number}'s link is not a #${FORUM} post`);
    return;
  }
  const reply = await replyFor(gh, issue);
  const states = (forum.available_tags ?? []).filter((t) => STATE_TAGS.includes(t.name));
  const tag = states.find((t) => t.name === reply.tag);
  // A reopened and closed again issue changes the state; a post holds at most five tags.
  const kept = (thread.applied_tags ?? []).filter((id) => !states.some((t) => t.id === id));
  const tags = [...kept.slice(0, tag ? 4 : 5), ...(tag ? [tag.id] : [])];
  // Posting reopens an archived post by itself; the tags need it open first.
  await api("PATCH", `/channels/${thread.id}`, { archived: false, applied_tags: tags });
  await api("POST", `/channels/${thread.id}/messages`, {
    content: reply.content,
    allowed_mentions: { parse: [] },
    flags: 4, // SUPPRESS_EMBEDS
  });
  console.log(`issue #${number} closed: told "${thread.name}"${tag ? `, tagged ${reply.tag}` : ""}`);
}

async function main() {
  const [mode, number] = process.argv.slice(2);
  const token = process.env.DISCORD_BOT_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token) throw new Error("DISCORD_BOT_TOKEN is not set");
  if (!process.env.GITHUB_TOKEN || !repo) throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY must be set");
  const api = discord(token);
  const gh = github(process.env.GITHUB_TOKEN, repo);
  if (mode === "file") return file(api, gh);
  if (mode === "reactions") return reactions(api, gh);
  if (mode === "closed" && number) return closed(api, gh, number);
  throw new Error("usage: forum-issues.mjs file | reactions | closed <number>");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(`error: ${error.message}`);
    process.exit(1);
  });
}
