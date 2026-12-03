setfenv(1, SpokenEnv)

local function IsOlder(installed, current)
    local a, b, c = installed:match("^(%d+)%.(%d+)%.(%d+)$")
    if not a then return false end
    local x, y, z = current:match("^(%d+)%.(%d+)%.(%d+)$")
    a, b, c = tonumber(a), tonumber(b), tonumber(c)
    x, y, z = tonumber(x), tonumber(y), tonumber(z)
    if a ~= x then return a < x end
    if b ~= y then return b < y end
    return c < z
end

local function AnnounceUpdates()
    local checked = {}
    for _, language in ipairs(Languages:Installed()) do
        for _, folder in ipairs(language.folders) do
            local current = PackVersions[folder]
            if current and not checked[folder] then
                checked[folder] = true
                local installed = GetAddOnMetadata(folder, "Version")
                if installed and IsOlder(installed, current) then
                    local _, title = GetAddOnInfo(folder)
                    local name = title and title ~= "" and title or folder
                    DEFAULT_CHAT_FRAME:AddMessage("|cffffd100[Spoken]|r "
                        .. format(L.VOICE_PACK_UPDATE_FMT, name, installed, current))
                end
            end
        end
    end
end

local events = CreateFrame("Frame")
events:RegisterEvent("PLAYER_ENTERING_WORLD")
events:SetScript("OnEvent", function()
    events:UnregisterEvent("PLAYER_ENTERING_WORLD")
    -- Let the login burst of addon messages pass before showing updates.
    C_Timer.After(10, AnnounceUpdates)
end)
