setfenv(1, SpokenEnv)

-- The client appears to look through every file under Interface\AddOns on /reload, switched-off
-- addons included. An addon cannot count files, so each pack's .toc carries its count.
SlowReload = {
    SLOW = 2, -- seconds
    -- Seconds. Longer than this, the computer's clock was changed.
    LONGEST = 600,
    -- With fewer voice files than this in all, something else is slow.
    FEWEST_FILES = 20000,
    DELAY = 5,
    NAMED = 3,
}

-- The site sends it on to docs/spoken/RECORDINGS-FOLDER.md.
local GUIDE_URL = Spoken.SITE_URL .. "/reload"

-- time(), not GetTime or GetTimePreciseSec: it is the computer's clock, so a reload cannot restart
-- it, and it is not held at the last drawn frame's value.
local loadedAt = time()

local function Saved()
    local global = Addon.db.global
    if type(global.SlowReload) ~= "table" then global.SlowReload = {} end
    return global.SlowReload
end

function SlowReload:Elapsed(leftAt)
    if type(leftAt) ~= "number" then return nil end
    local elapsed = loadedAt - leftAt
    if elapsed < 0 or elapsed > self.LONGEST then return nil end
    return elapsed
end

--- A pack built before the count was written is left out.
function SlowReload:Packs()
    local packs, total = {}, 0
    for i, folder, count in Spoken:EnumerateAddonsWithKey("X-Spoken-Files") do
        local files = tonumber(count)
        local first = GetAddOnMetadata(i, "X-Spoken-FirstFile")
        if files and first and SoundUtils:InAddOns(folder, first) then
            table.insert(packs, { folder = folder, files = files })
            total = total + files
        end
    end
    table.sort(packs, function(a, b)
        if a.files ~= b.files then return a.files > b.files end
        return a.folder < b.folder
    end)
    return packs, total
end

--- `guide` is the address of the steps for a player without Spoken Manager.
function SlowReload:Message(packs, guide)
    local lines = {}
    for i = 1, math.min(self.NAMED, #packs) do
        local files = packs[i].files
        lines[i] = format(L.SLOW_RELOAD_PACK_FMT, Addon:Title(packs[i].folder),
            BreakUpLargeNumbers and BreakUpLargeNumbers(files) or files)
    end
    return format(L.SLOW_RELOAD_FMT, table.concat(lines, "\n"), guide)
end

local function Hide()
    Saved().hide = true
end
Chat:OnLink("slow-reload-hide", Hide)
Chat:OnLink("slow-reload-guide", function() Spoken:ShowContribution(GUIDE_URL, nil, true) end)

function SlowReload:Warn()
    if InCombatLockdown and InCombatLockdown() then
        SpokenLayout.AfterCombat(function() self:Warn() end)
        return
    end
    -- With sound off no file plays, so files kept outside AddOns cannot be told from the rest.
    if SoundUtils:WhyInaudible("Master") then return end
    local packs, total = self:Packs()
    if total < self.FEWEST_FILES then return end
    Saved().told = true
    local address = GUIDE_URL:gsub("^https?://", "")
    -- A window an addon opens by itself can hang the client under the controller UI.
    if SpokenLayout.IsGamepadUI() then
        local message = self:Message(packs, Chat:Link("slow-reload-guide", address))
        DEFAULT_CHAT_FRAME:AddMessage(Chat:Line(message:gsub("\n+", "\n") .. " " .. Chat:Link("slow-reload-hide", L.SLOW_RELOAD_HIDE)))
        return
    end
    SpokenLayout.Confirm(self:Message(packs, address), L.SLOW_RELOAD_HIDE, OKAY, Hide, true)
end

function SlowReload:Entered(isLogin, isReload)
    local saved = Saved()
    local leftAt = saved.leftAt
    saved.leftAt = nil
    -- Kept over a reload, which would otherwise start a new session each time.
    if isLogin then saved.told = nil end
    if not isReload then return end
    local elapsed = self:Elapsed(leftAt)
    if not elapsed then return end
    saved.slow = elapsed > self.SLOW and (saved.slow or 0) + 1 or 0
    if saved.slow < 2 or saved.told or saved.hide then return end
    C_Timer.After(self.DELAY, function() self:Warn() end)
end

local events = CreateFrame("Frame")
events:RegisterEvent("PLAYER_ENTERING_WORLD")
events:RegisterEvent("PLAYER_LOGOUT")
events:SetScript("OnEvent", function(self, event, isLogin, isReload)
    if event == "PLAYER_LOGOUT" then
        Saved().leftAt = time()
        return
    end
    -- Fires again at every loading screen.
    self:UnregisterEvent("PLAYER_ENTERING_WORLD")
    SlowReload:Entered(isLogin, isReload)
end)
