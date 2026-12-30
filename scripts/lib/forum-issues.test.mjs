import { test } from "node:test";
import assert from "node:assert/strict";

import {
  attachmentsOf, closedReply, file, github, isForum, isModerator, issueFor, labelsFor, messageIssueFor, messageOf, reaction, threadOf,
} from "./forum-issues.mjs";

const thread = { id: "222", name: "Quest text cut off", thread_metadata: { create_timestamp: "2026-10-20T12:00:00.000Z" } };
const starter = (content, extra = {}) => ({ content, author: { username: "pud2000", global_name: "Pud" }, attachments: [], ...extra });

test("only the footer's link stands for the post, not a link the post itself quotes", () => {
  assert.deepEqual(threadOf("Posted by **Pud** in [#bugs](https://discord.com/channels/111/222) on Discord"),
    { guild: "111", thread: "222" });
  assert.deepEqual(threadOf("Posted by **Pud** in [#bugs-forever-era](https://discord.com/channels/111/222) on Discord"),
    { guild: "111", thread: "222" });
  assert.deepEqual(threadOf("Posted by **Pud** in [#bugs-and-ideas](https://discord.com/channels/111/222) on Discord"),
    { guild: "111", thread: "222" });
  assert.equal(threadOf("Posted by **Pud** in [#bugs-1-12](https://discord.com/channels/111/222) on Discord"), null);
  assert.equal(threadOf("See https://discord.com/channels/111/222/333 for the message"), null);
  assert.equal(threadOf(null), null);
  const issue = issueFor({ guild: "111", thread, starter: starter("Same as https://discord.com/channels/111/999"), tagNames: [] });
  assert.deepEqual(threadOf(issue.body), { guild: "111", thread: "222" });
});

test("the forum is found under its name alone", () => {
  for (const name of ["bugs", "🐞｜bugs"]) assert.ok(isForum({ name }), name);
  for (const name of ["bugs-forever-era", "bugs-1-12", "old-bugs"]) assert.ok(!isForum({ name }), name);
});

test("a post's @names and #numbers neither ping nor link on GitHub", () => {
  const issue = issueFor({ guild: "111", thread: { ...thread, name: "Broken since #12" }, starter: starter("ask @octocat"), tagNames: [] });
  assert.equal(issue.title, "Broken since #​12");
  assert.match(issue.body, /> ask @​octocat/);
});

test("tags become the repository's labels, always with from-discord and never twice", () => {
  assert.deepEqual(labelsFor(["Bug", "Quests", "Gossip", "Forever"]), ["from-discord", "bug", "Addon / Spoken Quests"]);
  assert.deepEqual(labelsFor([]), ["from-discord"]);
});

test("the issue quotes the post line by line and links back to it", () => {
  const issue = issueFor({ guild: "111", thread, starter: starter("Mulgore quests are silent.\n\nOnly Contribute shows."), tagNames: ["Bug"] });
  assert.equal(issue.title, "Quest text cut off");
  assert.equal(issue.body, [
    "**Original report**",
    "> Mulgore quests are silent.",
    ">",
    "> Only Contribute shows.",
    "",
    "---",
    "Posted by **Pud** in [#bugs](https://discord.com/channels/111/222) on Discord · 2026-10-20T12:00:00.000Z",
  ].join("\n"));
  assert.deepEqual(threadOf(issue.body), { guild: "111", thread: "222" });
});

test("a post with only pictures, or whose first message is gone, still files", () => {
  const pictures = issueFor({ guild: "111", thread, starter: starter(""), tagNames: [], files: ["![one](https://a/1)", "https://a/2"] });
  assert.match(pictures.body, /> \(no text\)\n\n!\[one\]\(https:\/\/a\/1\)\n\nhttps:\/\/a\/2\n\n---\n/);
  assert.match(issueFor({ guild: "111", thread, starter: null, tagNames: [] }).body, /Posted by \*\*someone\*\*/);
});

// Discord's CDN serving `contents` by URL, and GitHub's upload endpoint answering `status`.
function fakeFiles(t, contents, { status = 201 } = {}) {
  const uploads = [];
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", async (address, init = {}) => {
    const at = new URL(address);
    if (at.host === "uploads.github.com") {
      uploads.push({ query: Object.fromEntries(at.searchParams), body: Buffer.from(init.body).toString(), auth: init.headers.Authorization });
      return Response.json(status === 201 ? { url: `https://github.com/user-attachments/assets/${uploads.length}` } : { message: "no" }, { status });
    }
    if (at.href === "https://api.github.com/repos/o/r") return Response.json({ id: 42 });
    return address in contents ? new Response(contents[address]) : new Response("gone", { status: 404 });
  });
  return uploads;
}
const attached = (filename, extra = {}) => ({ filename, size: 10, url: `https://cdn/${filename}`, ...extra });
const LINK = "https://discord.com/channels/1/2/3";

test("a screenshot and a video are uploaded to GitHub and shown in the issue", async (t) => {
  const uploads = fakeFiles(t, { "https://cdn/shot[1].PNG": "png bytes", "https://cdn/clip.mp4": "mp4 bytes" });
  const files = await attachmentsOf(github("tok", "o/r"), { attachments: [attached("shot[1].PNG"), attached("clip.mp4")] }, LINK);
  assert.deepEqual(files, [
    "![shot\\[1\\].PNG](https://github.com/user-attachments/assets/1)",
    "https://github.com/user-attachments/assets/2",
  ]);
  assert.deepEqual(uploads[0], {
    query: { name: "shot[1].PNG", content_type: "image/png", repository_id: "42" }, body: "png bytes", auth: "Bearer tok",
  });
  assert.equal(uploads[1].query.content_type, "video/mp4");
});

test("a text file is quoted whole, in a fence its own backticks cannot close", async (t) => {
  fakeFiles(t, { "https://cdn/error.log": "line 1\n```\n@rusty\n" });
  const [file] = await attachmentsOf(null, { attachments: [attached("error.log")] }, LINK);
  assert.equal(file, "<details><summary>error.log</summary>\n\n````\nline 1\n```\n@rusty\n````\n\n</details>");
});

test("a file GitHub cannot take, or that fails to copy, is named with a link to the message", async (t) => {
  const named = (name) => [`\`${name}\` is attached to [the Discord message](${LINK}).`];
  const uploads = fakeFiles(t, { "https://cdn/shot.png": "png" }, { status: 404 });
  const gh = github("tok", "o/r");
  const one = (file) => attachmentsOf(gh, { attachments: [file] }, LINK);
  assert.deepEqual(await one(attached("shot.png")), named("shot.png"));
  assert.equal(uploads.length, 1);
  assert.deepEqual(await one(attached("WTF.zip")), named("WTF.zip"));
  assert.deepEqual(await one(attached("deleted.png")), named("deleted.png"));
  assert.deepEqual(await one(attached("huge.mp4", { size: 500 * 1024 * 1024 })), named("huge.mp4"));
  assert.equal(uploads.length, 1);
});

test("text files share one issue's room, so its body stays under GitHub's limit", async (t) => {
  fakeFiles(t, { "https://cdn/a.txt": "a".repeat(30000), "https://cdn/b.txt": "b".repeat(30000) });
  const files = await attachmentsOf(null, { attachments: [attached("a.txt", { size: 30000 }), attached("b.txt", { size: 30000 })] }, LINK);
  assert.match(files[0], /^<details>/);
  assert.match(files[1], /^`b\.txt` is attached/);
});

const url = "https://github.com/o/r/issues/5";
const closedAt = "2026-12-11T20:10:57Z";
const closedIssue = (state_reason) => ({ state_reason, html_url: url, closed_at: closedAt });
const comment = (body, created_at = "2026-12-11T20:10:00Z", extra = {}) =>
  ({ body, created_at, author_association: "OWNER", user: { login: "rusty-key", type: "User" }, ...extra });

test("a closed issue tags the post Fixed, Not planned, or nothing for a duplicate", () => {
  assert.equal(closedReply(closedIssue("completed")).tag, "Fixed");
  assert.equal(closedReply(closedIssue("not_planned")).tag, "Not planned");
  assert.equal(closedReply(closedIssue("duplicate")).tag, null);
});

test("a closed issue relays the maintainer's comment instead of promising a release", () => {
  const reply = closedReply(closedIssue("completed"), { comments: [comment("Not a Spoken issue, it came from another addon.")] });
  assert.equal(reply.content, `This was closed as done: ${url}\n> Not a Spoken issue, it came from another addon.`);
});

test("the latest maintainer comment up to the close is the one relayed", () => {
  const reply = closedReply(closedIssue("completed"), {
    comments: [
      comment("Looking into it.", "2026-12-11T20:05:00Z", { author_association: "MEMBER" }),
      comment("Fixed on the site,\nthe zhTW line is voiced again.", "2026-12-11T20:10:57Z", { author_association: "COLLABORATOR" }),
      comment("Thanks, works now!", "2026-12-11T20:12:00Z", { author_association: "NONE" }),
      comment("Reopen if it comes back.", "2026-12-12T08:00:00Z"),
    ],
  });
  assert.equal(reply.content, `This was closed as done: ${url}\n> Fixed on the site,\n> the zhTW line is voiced again.`);
});

test("a comment from long before the close is not about the close", () => {
  const reply = closedReply(closedIssue("completed"), { comments: [comment("Can you send your SavedVariables?", "2026-12-01T09:00:00Z")] });
  assert.equal(reply.content, `This was closed as done: ${url}`);
});

test("after a reopen, what explained the earlier close is not repeated", () => {
  const comments = [comment("Fixed in the deDE pack 1.4.", "2026-12-11T20:09:00Z")];
  const reply = closedReply(closedIssue("not_planned"), { comments, reopenedAt: "2026-12-11T20:09:30Z" });
  assert.equal(reply.content, `This one won't be done, I'm afraid. The issue says why: ${url}`);
});

test("players, outside contributors and bots do not speak for the project", () => {
  const reply = closedReply(closedIssue("completed"), {
    comments: [
      comment("Me too!", undefined, { author_association: "NONE" }),
      comment("I sent a PR for this.", undefined, { author_association: "CONTRIBUTOR" }),
      comment("Labeled.", undefined, { user: { login: "github-actions[bot]", type: "Bot" } }),
    ],
  });
  assert.equal(reply.content, `This was closed as done: ${url}`);
});

test("with no maintainer comment, the reply promises nothing", () => {
  const done = closedReply(closedIssue("completed")).content;
  assert.equal(done, `This was closed as done: ${url}`);
  assert.doesNotMatch(done, /release|fixed/i);
  assert.equal(closedReply(closedIssue("not_planned")).content,
    `This one won't be done, I'm afraid. The issue says why: ${url}`);
  assert.equal(closedReply(closedIssue("duplicate")).content, `This one is already tracked in another issue: ${url}`);
});

test("a duplicate links the issue it duplicates", () => {
  const duplicateOf = "https://github.com/o/r/issues/3";
  assert.equal(closedReply(closedIssue("duplicate"), { duplicateOf }).content,
    `This one is already tracked in another issue: ${duplicateOf}`);
  assert.equal(closedReply(closedIssue("duplicate"), { duplicateOf, comments: [comment("Same as the Ctrl+S one.")] }).content,
    `This one is already tracked in another issue: ${duplicateOf}\n> Same as the Ctrl+S one.`);
});

test("the relayed comment drops a Claude signature and links issue numbers", () => {
  const reply = closedReply(closedIssue("duplicate"), { comments: [comment("Duplicate of #3.\n\n— Claude\n")] });
  assert.equal(reply.content,
    `This one is already tracked in another issue: ${url}\n> Duplicate of [#3](https://github.com/o/r/issues/3).`);
});

test("the relayed comment pings nobody", () => {
  const reply = closedReply(closedIssue("completed"), { comments: [comment("@everyone see <@123> and @here")] });
  assert.doesNotMatch(reply.content, /@(everyone|here)|<@\d/);
  assert.match(reply.content, /@​everyone/);
});

test("a long comment is cut to fit one Discord message", () => {
  const reply = closedReply(closedIssue("completed"), { comments: [comment("word ".repeat(1000))] });
  assert.ok(reply.content.length <= 2000, `${reply.content.length}`);
  assert.ok(reply.content.startsWith(`This was closed as done: ${url}\n> word word`));
  assert.ok(reply.content.endsWith("…"));
});

test("a 🐛 issue quotes the message after the ones before it, and its footer links the message", () => {
  const msg = (id, name, content, at) => ({ id, content, timestamp: at, author: { username: name }, attachments: [] });
  const issue = messageIssueFor({
    guild: "111",
    channel: { id: "333", name: "🍺｜general" },
    target: msg("3", "pud2000", "Mulgore quests are silent\nsince the update", "2026-10-21T10:02:00.000Z"),
    context: [msg("1", "rusty", "which pack?", "2026-10-21T10:00:00.000Z"), msg("2", "pud2000", "@rusty all of them #12", "2026-10-21T10:01:00.000Z")],
    reactor: { username: "nucabe" },
  });
  assert.equal(issue.title, "Mulgore quests are silent");
  assert.deepEqual(issue.labels, ["from-discord"]);
  assert.ok(issue.body.indexOf("which pack?") < issue.body.indexOf("Mulgore quests are silent"));
  assert.match(issue.body, /@​rusty all of them #​12/);
  assert.deepEqual(messageOf(issue.body), { guild: "111", channel: "333", message: "3" });
  assert.equal(threadOf(issue.body), null);
});

test("a forum post's footer is not read as a message, nor a message's as a post", () => {
  const post = issueFor({ guild: "111", thread, starter: starter("x"), tagNames: [] });
  assert.equal(messageOf(post.body), null);
});

test("moderators are the owner and members whose roles manage messages", () => {
  const guild = {
    id: "g",
    owner_id: "rusty",
    roles: [
      { id: "g", permissions: "1024" }, // @everyone: view channel only
      { id: "mod", permissions: String(1 << 13) },
      { id: "member", permissions: "0" },
    ],
  };
  assert.ok(isModerator({ user: { id: "rusty" }, roles: [] }, guild));
  assert.ok(isModerator({ user: { id: "nucabe" }, roles: ["mod", "member"] }, guild));
  assert.ok(!isModerator({ user: { id: "pud" }, roles: ["member"] }, guild));
});

// A server with the forum, one #general and a moderator, for `reaction`. Messages are by id.
function fakeServer(messages, { reactors = [{ id: "mod" }] } = {}) {
  const posted = [];
  const issues = [];
  const msg = (id) => messages.find((m) => m.id === id);
  const api = async (method, path, body) => {
    if (method === "POST") {
      posted.push({ path, body });
      return { id: "new" };
    }
    if (path === "/users/@me/guilds") return [{ id: "g" }];
    if (path === "/guilds/g/channels") return [{ id: "forum", guild_id: "g", name: "bugs", type: 15 }];
    if (path === "/guilds/g") return { id: "g", owner_id: "owner", roles: [{ id: "g", permissions: "0" }, { id: "modrole", permissions: String(1n << 13n) }] };
    if (path === "/guilds/g/members/mod") return { user: { id: "mod" }, roles: ["modrole"] };
    if (path.startsWith("/guilds/g/members/")) return { user: { id: "x" }, roles: [] };
    if (path === "/channels/general") return { id: "general", name: "general", type: 0, parent_id: null };
    if (path.includes("/reactions/")) return reactors;
    const one = path.match(/^\/channels\/general\/messages\/(\d+)$/);
    if (one) return msg(one[1]);
    const after = path.match(/after=(\d+)/);
    if (after) return messages.filter((m) => BigInt(m.id) > BigInt(after[1]));
    const before = path.match(/before=(\d+)&limit=(\d+)/);
    if (before) return messages.filter((m) => BigInt(m.id) < BigInt(before[1])).slice(-Number(before[2]));
    throw new Error(`unexpected ${method} ${path}`);
  };
  const gh = async (method, path, body) => {
    if (method === "GET") return [];
    issues.push(body);
    return { number: 7, html_url: "https://github.com/o/r/issues/7" };
  };
  return { api, gh, posted, issues };
}

const said = (id, content, extra = {}) => ({ id, content, author: { id: `u${id}`, username: `p${id}` }, timestamp: "2026-11-16T10:00:00Z", ...extra });
const bugged = { reactions: [{ emoji: { name: "🐛" } }] };

test("reaction files a moderator's 🐛 message with the messages before it, oldest first", async () => {
  const server = fakeServer([said("1", "first"), said("2", "second"), said("3", "Gossip is silent", bugged), said("4", "later")]);
  await reaction(server.api, server.gh, "general", "3");
  assert.equal(server.issues.length, 1);
  assert.equal(server.issues[0].title, "Gossip is silent");
  const body = server.issues[0].body;
  assert.ok(body.includes("first") && body.includes("second"));
  assert.ok(body.indexOf("first") < body.indexOf("second"));
  assert.ok(!server.issues[0].body.includes("later"));
  assert.equal(server.posted[0].body.message_reference.message_id, "3");
});

test("reaction files nothing twice, nor for a 🐛 from someone who is not a moderator", async () => {
  const filed = { author: { bot: true }, content: "Logged on GitHub as #7", message_reference: { message_id: "3" } };
  const again = fakeServer([said("3", "Gossip is silent", bugged), said("4", "", filed)]);
  await reaction(again.api, again.gh, "general", "3");
  assert.equal(again.issues.length, 0);

  const player = fakeServer([said("3", "Gossip is silent", bugged)], { reactors: [{ id: "someone" }] });
  await reaction(player.api, player.gh, "general", "3");
  assert.equal(player.issues.length, 0);
});

test("reaction copies the attachments of the marked message and of the ones before it", async (t) => {
  fakeFiles(t, { "https://cdn/before.txt": "from before", "https://cdn/marked.txt": "from marked" });
  const server = fakeServer([
    said("1", "see this", { attachments: [attached("before.txt")] }),
    said("2", "Gossip is silent", { ...bugged, attachments: [attached("marked.txt"), attached("x.zip")] }),
  ]);
  await reaction(server.api, server.gh, "general", "2");
  const { body } = server.issues[0];
  const order = ["see this", "from before", "Gossip is silent", "from marked", "`x.zip` is attached to [the Discord message](https://discord.com/channels/g/general/2)"]
    .map((text) => body.indexOf(text));
  assert.ok(order.every((at) => at >= 0));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("a new forum post's issue carries its attachments", async (t) => {
  fakeFiles(t, { "https://cdn/error.txt": "the error" });
  const issues = [];
  const api = async (method, path) => {
    if (method === "POST") return {};
    if (path === "/users/@me/guilds") return [{ id: "g" }];
    if (path === "/guilds/g/channels") return [{ id: "forum", guild_id: "g", name: "bugs", type: 15 }];
    if (path === "/guilds/g/threads/active") return { threads: [{ ...thread, parent_id: "forum" }] };
    if (path === "/channels/222/messages/222") return starter("see attached", { attachments: [attached("error.txt")] });
    if (path === "/channels/222/messages?limit=50") return [];
    throw new Error(`unexpected ${method} ${path}`);
  };
  const gh = async (method, path, body) => {
    if (method === "GET") return [];
    issues.push(body);
    return { number: 7, html_url: "https://github.com/o/r/issues/7" };
  };
  await file(api, gh);
  assert.match(issues[0].body, /the error/);
});
