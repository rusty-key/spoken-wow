-- The chat line for a team's voice the player's list leaves out (Spoken's VoiceNotice.lua): a
-- community pack plays only from that list, so one installed and never added stays silent. Run
-- with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

local PLAIN = { folder = "SpokenQuestsAudio_enUS", meta = { ["X-SpokenQuests-Language"] = "enUS" } }
local TEAM = { folder = "SpeakStone_Quests", meta = { ["X-SpokenQuests-Language"] = "enUS",
    ["X-Spoken-Team"] = "speakstone", ["X-Spoken-TeamName"] = "SpeakStone" } }

local function Boot(addons, settings)
    _G.Spoken, _G.SpokenEnv = nil, nil
    _G.SpokenSettings = settings
    stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.SetLocale("enUS")
    stub.SetAddOns(addons)
    stub.chat = {}
    local env = stub.LoadSpoken(SPOKEN)
    return env, _G.Spoken
end

local function Said() return table.concat(stub.chat, "\n") end

---------------------------------------------------------------- no list
local env, Spoken = Boot({ PLAIN, TEAM })
env.VoiceNotice:Announce()
Expect("a team's voice the player never added is named in chat", #stub.chat, 1)
Expect("...by its name", Said():find("English · SpeakStone", 1, true) ~= nil, true)
Expect("...saying where to add it", Said():find("Add it under", 1, true) ~= nil, true)
Expect("...the plain voice is not", Said():find("English is installed", 1, true), nil)
stub.chat = {}
env.VoiceNotice:Announce()
Expect("...once: the next login says nothing", #stub.chat, 0)

---------------------------------------------------------------- a list with it
env, Spoken = Boot({ PLAIN, TEAM })
Spoken:SetVoiceOrder({ "enUS_speakstone", "enUS" })
env.VoiceNotice:Announce()
Expect("a voice in the player's list is not named", #stub.chat, 0)

---------------------------------------------------------------- a list without it
env, Spoken = Boot({ PLAIN, TEAM })
Spoken:SetVoiceOrder({ "enUS" })
env.VoiceNotice:Announce()
Expect("a list that leaves it out names it", #stub.chat, 1)
Expect("...and the list stays the player's", table.concat(Spoken:GetVoiceOrder(), ","), "enUS")

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll voice notice tests passed")
