setfenv(1, SpokenEnv)

-- A chat line, once per voice, when a team's voice pack is installed that the player's list of
-- voices does not have. Spoken plays a team's voice only from that list, so without it a community
-- pack installed and never added stays silent and looks broken. The list is the player's, so it is
-- only pointed at, never changed.

VoiceNotice = {
    -- Seconds after entering the world: the login burst of addon messages would bury it.
    DELAY = 12,
}

local LINK = "addon:Spoken:voices"
local TAG = "|cffffff00[|r|cffffd100Spoken|r |TInterface\\AddOns\\Spoken\\icon.tga:0:0:0:0|t|cffffff00]|r "
local TEXT, LINK_COLOR = "|cffa0a0ff", "|cff66bbff"

--- The installed team voices the player's list leaves out and was not yet told of, in Voices order.
function VoiceNotice:Unlisted()
    local told = Addon.db.global.ToldVoices
    local listed = {}
    for _, code in ipairs(Spoken:GetVoiceOrder() or {}) do listed[code] = true end
    local found = {}
    for _, voice in ipairs(Languages:Voices()) do
        if voice.team and not listed[voice.code] and not (type(told) == "table" and told[voice.code]) then
            table.insert(found, voice.code)
        end
    end
    return found
end

function VoiceNotice:Message(code)
    local link = format("%s|H%s|h[%s]|h|r%s", LINK_COLOR, LINK, L.OPT_LANGUAGE_TITLE, TEXT)
    return TAG .. TEXT .. format(L.VOICE_NOT_LISTED_FMT, Spoken:VoiceName(code), link) .. "|r"
end

function VoiceNotice:Announce()
    local told = Addon.db.global.ToldVoices
    if type(told) ~= "table" then
        told = {}
        Addon.db.global.ToldVoices = told
    end
    for _, code in ipairs(self:Unlisted()) do
        DEFAULT_CHAT_FRAME:AddMessage(self:Message(code))
        told[code] = true
    end
end

EventRegistry:RegisterCallback("SetItemRef", function(_, link)
    if link == LINK then Spoken:OpenSettings() end
end, VoiceNotice)

local events = CreateFrame("Frame")
events:RegisterEvent("PLAYER_ENTERING_WORLD")
events:SetScript("OnEvent", function()
    events:UnregisterEvent("PLAYER_ENTERING_WORLD")
    C_Timer.After(VoiceNotice.DELAY, function() VoiceNotice:Announce() end)
end)
