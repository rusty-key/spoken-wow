setfenv(1, SpokenEnv)

-- Links are "addon:" hyperlinks: on Forever, Classic Era and TBC Anniversary alike the client's
-- SetItemRef hands that type to EventRegistry's "SetItemRef" event and stops there. Any other
-- made-up type falls through to the item tooltip.
Chat = {}

-- The tag other addons' announcements wear: gold brackets around the name and icon.
local TAG = "|cffffff00[|r|cffffd100Spoken|r |TInterface\\AddOns\\Spoken\\icon.tga:0:0:0:0|t|cffffff00]|r "
local TEXT, LINK_COLOR = "|cffa0a0ff", "|cff66bbff"

local actions = {}

function Chat:Line(text)
    return TAG .. TEXT .. text .. "|r"
end

function Chat:Link(id, label)
    return format("%s|Haddon:Spoken:%s|h[%s]|h|r%s", LINK_COLOR, id, label, TEXT)
end

function Chat:OnLink(id, action)
    actions["addon:Spoken:" .. id] = action
end

--- After the first entering of the world, late enough that the login burst of addon messages does
--- not bury the line.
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
