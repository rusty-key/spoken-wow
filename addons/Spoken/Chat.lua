setfenv(1, SpokenEnv)

-- Spoken's own lines in chat: one look for all of them, and links that act when clicked.
--
-- A link is an "addon:" hyperlink: on Forever, Classic Era and TBC Anniversary alike the client's
-- SetItemRef hands that type to EventRegistry's "SetItemRef" event and stops there. Any other
-- made-up type falls through to the item tooltip.
Chat = {}

-- The tag other addons' announcements wear: gold brackets around the name and icon.
local TAG = "|cffffff00[|r|cffffd100Spoken|r |TInterface\\AddOns\\Spoken\\icon.tga:0:0:0:0|t|cffffff00]|r "
local TEXT, LINK_COLOR = "|cffa0a0ff", "|cff66bbff"

-- [link] = what a click on it does.
local actions = {}

--- `text` as a line of Spoken's, tagged and in its colour.
function Chat:Line(text)
    return TAG .. TEXT .. text .. "|r"
end

--- A link showing `label`, for a line made by Line; a click on it runs what OnLink gave for `id`.
function Chat:Link(id, label)
    return format("%s|Haddon:Spoken:%s|h[%s]|h|r%s", LINK_COLOR, id, label, TEXT)
end

function Chat:OnLink(id, action)
    actions["addon:Spoken:" .. id] = action
end

--- Run `action` `seconds` after the first time the player enters the world, where the login burst
--- of addon messages would no longer bury a line.
function Chat:AfterLogin(seconds, action)
    local events = CreateFrame("Frame")
    events:RegisterEvent("PLAYER_ENTERING_WORLD")
    events:SetScript("OnEvent", function()
        events:UnregisterEvent("PLAYER_ENTERING_WORLD")
        C_Timer.After(seconds, action)
    end)
end

EventRegistry:RegisterCallback("SetItemRef", function(_, link)
    local action = actions[link]
    if action then action() end
end, Chat)
