local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)

stub.SetClient("16001")
stub.ResetFrames()
stub.ResetTimers()
stub.ResetUIActions()
local addons = {
    { folder = "Alliance_esMX", title = "Spanish (AL) Quests: Alliance", meta = {
        ["X-VoiceOver-DataModule-Version"] = "1", Version = "2.9.3" } },
    { folder = "TeamPlaces", title = "Places: Team", meta = {
        ["X-SpokenPlaces-Language"] = "frFR", ["X-SpokenPlaces-Lore"] = "1",
        ["X-SpokenZones-Language"] = "enUS", ["X-Spoken-Team"] = "team", Version = "1.1.9" } },
    { folder = "Readables", meta = { ["X-SpokenReadables-Language"] = "deDE", Version = "2.1.0" } },
    { folder = "Bosses", meta = { ["X-SpokenBosses-Language"] = "enUS", Version = "3.0.0" } },
    { folder = "Disabled", loadable = false, reason = "DISABLED", meta = {
        ["X-SpokenPlaces-Language"] = "enUS", Version = "1.0.0" } },
    { folder = "Beta", meta = { ["X-SpokenPlaces-Language"] = "enUS", Version = "1.1.0-beta" } },
    { folder = "BadVersion", meta = { ["X-SpokenPlaces-Language"] = "enUS", Version = "1..1.0" } },
    { folder = "MissingVersion", meta = { ["X-SpokenPlaces-Language"] = "enUS" } },
    { folder = "TextOnly", meta = {
        ["X-Spoken-Text"] = "enUS", ["X-Spoken-TextFormat"] = "1", Version = "1.0.0" } },
}
for i = 1, 12 do
    addons[#addons + 1] = {
        folder = "SpokenPlacesAudioLongFolder_" .. i,
        meta = { ["X-SpokenPlaces-Language"] = "enUS", Version = "1.0.0" },
    }
end
stub.SetAddOns(addons)

local guild, group
local prefix
local sent = {}
_G.LE_PARTY_CATEGORY_HOME = 1
_G.IsInGuild = function() return guild == true end
_G.IsInGroup = function() return group ~= nil end
_G.IsInRaid = function() return group == "RAID" end
_G.C_ChatInfo = {
    RegisterAddonMessagePrefix = function(name)
        prefix = name
        return 0
    end,
    SendAddonMessage = function(name, message, channel)
        assert(name == prefix and #message <= 240)
        assert((channel == "GUILD" and guild) or channel == group)
        sent[#sent + 1] = { message = message, channel = channel }
        stub.FireEvent("CHAT_MSG_ADDON", name, message, channel, "Self-Realm")
        return 0
    end,
}
local env = stub.LoadSpoken(here .. "/../../addons/Spoken/")
env.Addon.db.global.Welcomed = true
env.Addon.db.profile.Contribute.HideFeedback = true
-- The team pack would also get the unlisted-voice notice, which is not what these tests count.
env.Addon.db.global.ToldVoices = setmetatable({}, { __index = function() return true end })
-- Replies wait a random part of REPLY_SPREAD; the shortest wait keeps the timings below exact.
math.random = function() return 0 end
local function Line(text) return env.Chat:Line(text) end

local function Receive(message, channel, name)
    stub.FireEvent("CHAT_MSG_ADDON", name or prefix, message, channel, "Peer-Realm")
end

local function Messages(channel, kind)
    local found = {}
    for _, entry in ipairs(sent) do
        if entry.channel == channel and entry.message:sub(1, 1) == kind then
            found[#found + 1] = entry.message
        end
    end
    return found
end

stub.FireEvent("PLAYER_ENTERING_WORLD", true, false)
stub.Advance(10)
Expect("registers the versioned protocol on login", prefix, "SpokenPacks1")
Expect("solo login sends no messages or notices", #sent + #stub.chat, 0)

guild, group = true, "PARTY"
stub.FireEvent("PLAYER_GUILD_UPDATE", "player")
stub.FireEvent("GROUP_ROSTER_UPDATE")
stub.FireEvent("GROUP_ROSTER_UPDATE")
stub.Advance(4)
local requests = Messages("PARTY", "Q")
Expect("requests split into bounded messages despite duplicate group events", #requests, 3)
Expect("guild gets the same versions", table.concat(Messages("GUILD", "Q")), table.concat(requests))
local advertised = table.concat(requests, " ")
Expect("all batches arrive", advertised:find("SpokenPlacesAudioLongFolder_9=1.0.0", 1, true) ~= nil, true)
Expect("only one version for a pack with multiple languages", select(2, advertised:gsub("TeamPlaces=", "")), 1)
Expect("advertises the installed pack, including its exact locale", advertised:find("Alliance_esMX=2.9.3", 1, true) ~= nil, true)
Expect("disabled, text-only and non-release packs stay out of requests",
    advertised:find("Disabled=") or advertised:find("TextOnly=") or advertised:find("Beta=")
        or advertised:find("BadVersion=") or advertised:find("MissingVersion="), nil)

Receive("V Alliance_esMX=99.0.0", "WHISPER")
Receive("V Alliance_esMX=99.0.0", "GUILD", "Unrelated")
Receive(stub.Secrets("V Alliance_esMX=99.0.0"), "GUILD")
stub.Secrets()
Receive("V Alliance_esMX=99.0.0 " .. string.rep("x", 240), "GUILD")
Receive("V Alliance_esES=99.0.0 Alliance=99.0.0 Alliance_esMX=1.2.3-beta TeamPlaces=9..9.9 TeamPlaces_other=99.0.0", "PARTY")
Receive("V Disabled=9.0.0 TextOnly=9.0.0 Readables=2.1.0 Bosses=2.9.9", "PARTY")
Expect("unsupported channels, unrelated packs and invalid claims stay quiet", #stub.chat, 0)

Receive("Q Alliance_esMX=2.10.0 TeamPlaces=1.2.0 Bosses=2.9.9", "PARTY")
Receive("V Alliance_esMX=2.11.0 TeamPlaces=1.1.10", "GUILD")
Expect("notice waits for other peers' replies", #stub.chat, 0)
stub.Advance(4)
Expect("responses wait for the channel's send interval", #Messages("PARTY", "V"), 0)
Receive("Q Bosses=2.9.9 Uninstalled=1.0.0", "PARTY")
stub.Advance(4)
Expect("coalesces requests and answers only with matching newer local packs",
    table.concat(Messages("PARTY", "V")), "V Bosses=3.0.0")
table.sort(stub.chat)
Expect("only the two older matching packs get notices", #stub.chat, 2)
Expect("the team pack gets its own notice", stub.chat[1],
    Line("Places: Team is out of date. Installed: 1.1.9. Newest version seen: 1.2.0."))
Expect("the newest matching region and faction version wins", stub.chat[2],
    Line("Spanish (AL) Quests: Alliance is out of date. Installed: 2.9.3. Newest version seen: 2.11.0."))
Expect("responses stay on the requesting channel", #Messages("GUILD", "V"), 0)
Receive("V Alliance_esMX=3.0.0 Bosses=2.9.9", "PARTY")
stub.Advance(4)
Expect("responses produce no reply and a pack gets one notice per session", #Messages("PARTY", "V") + #stub.chat, 3)

Receive("Q Bosses=2.9.9", "PARTY")
group = "RAID"
stub.FireEvent("GROUP_ROSTER_UPDATE")
stub.Advance(12)
Expect("queued reply expires on leaving a party", #Messages("PARTY", "V"), 1)
Expect("joining a raid starts discovery there", #Messages("RAID", "Q"), 3)

stub.FireEvent("GROUP_ROSTER_UPDATE")
stub.FireEvent("PLAYER_GUILD_UPDATE", "player")
stub.FireEvent("PLAYER_ENTERING_WORLD", false, false)
stub.Advance(12)
Expect("roster changes and loading screens do not ask the raid again", #Messages("RAID", "Q"), 3)
Expect("...nor the guild", #Messages("GUILD", "Q"), 3)
group = nil
stub.FireEvent("GROUP_ROSTER_UPDATE")
group = "RAID"
stub.FireEvent("GROUP_ROSTER_UPDATE")
stub.Advance(12)
Expect("leaving and joining a raid asks it again", #Messages("RAID", "Q"), 6)

Receive("Q Bosses=2.9.9", "RAID")
Receive("V Bosses=3.0.0", "RAID")
stub.Advance(12)
Expect("a peer's answer with our version cancels ours", #Messages("RAID", "V"), 0)
Receive("Q Bosses=2.9.9", "RAID")
Receive("V Bosses=2.9.9", "RAID")
stub.Advance(12)
Expect("an older answer does not", table.concat(Messages("RAID", "V")), "V Bosses=3.0.0")

local notices = #stub.chat
Receive("V Bosses=3.1.0", "RAID")
stub.Advance(4.5)
Receive("V Bosses=3.2.0", "RAID")
stub.Advance(7)
Expect("the notice waits for the slowest reply", stub.chat[#stub.chat],
    Line("Bosses is out of date. Installed: 3.0.0. Newest version seen: 3.2.0."))
notices = #stub.chat
env.Addon.db.profile.Contribute.HidePackUpdates = true
Receive("V Readables=2.2.0", "RAID")
stub.Advance(7)
Expect("hidden notices print nothing", #stub.chat, notices)

os.exit(Failures() == 0 and 0 or 1)
