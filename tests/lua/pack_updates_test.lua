local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)

stub.SetClient("16001")
stub.ResetFrames()
stub.ResetTimers()
stub.ResetUIActions()
stub.SetAddOns({
    { folder = "Alliance", title = "Quests: Alliance", meta = {
        ["X-VoiceOver-DataModule-Version"] = "1", Version = "2.9.3" } },
    { folder = "TeamPlaces", title = "Places: Team", meta = {
        ["X-SpokenPlaces-Language"] = "frFR", ["X-SpokenPlaces-Lore"] = "1",
        ["X-SpokenZones-Language"] = "enUS", ["X-Spoken-Team"] = "team", Version = "1.1.9" } },
    { folder = "Readables", meta = { ["X-SpokenReadables-Language"] = "deDE", Version = "2.1.0" } },
    { folder = "Bosses", meta = { ["X-SpokenBosses-Language"] = "enUS", Version = "3.0.0" } },
    { folder = "Unlisted", meta = { ["X-SpokenBosses-Language"] = "enUS", Version = "1.0.0" } },
    { folder = "Disabled", loadable = false, reason = "DISABLED", meta = {
        ["X-SpokenPlaces-Language"] = "enUS", Version = "1.0.0" } },
    { folder = "Beta", meta = { ["X-SpokenPlaces-Language"] = "enUS", Version = "1.1.0-beta" } },
    { folder = "BadVersion", meta = { ["X-SpokenPlaces-Language"] = "enUS", Version = "1..1.0" } },
    { folder = "MissingVersion", meta = { ["X-SpokenPlaces-Language"] = "enUS" } },
    { folder = "TextOnly", meta = {
        ["X-Spoken-Text"] = "enUS", ["X-Spoken-TextFormat"] = "1", Version = "1.0.0" } },
})

local env = stub.LoadSpoken(here .. "/../../addons/Spoken/")
env.Addon.db.global.Welcomed = true
env.Addon.db.profile.Contribute.HideFeedback = true
env.PackVersions = {
    Alliance = "2.10.0", TeamPlaces = "1.2.0", Readables = "2.1.0", Bosses = "2.9.9",
    Disabled = "2.0.0", Beta = "2.0.0", BadVersion = "2.0.0", MissingVersion = "2.0.0",
    TextOnly = "2.0.0", NotInstalled = "2.0.0",
}

stub.FireEvent("PLAYER_ENTERING_WORLD", true, false)
Expect("login waits for the chat frame to settle", #stub.chat, 0)
stub.Advance(10)
Expect("only the two older voice packs get notices", #stub.chat, 2)
Expect("names the split pack and gives both versions", stub.chat[1],
    "|cffffd100[Spoken]|r Quests: Alliance is out of date. Installed: 2.9.3. Latest known in Spoken Manager: 2.10.0.")
Expect("a team pack with two language markers gets one notice", stub.chat[2],
    "|cffffd100[Spoken]|r Places: Team is out of date. Installed: 1.1.9. Latest known in Spoken Manager: 1.2.0.")

stub.FireEvent("PLAYER_ENTERING_WORLD", false, false)
stub.Advance(10)
Expect("changing zones does not repeat the notices", #stub.chat, 2)

os.exit(Failures() == 0 and 0 or 1)
