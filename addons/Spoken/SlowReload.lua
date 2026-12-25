setfenv(1, SpokenEnv)

-- The client appears to look through every file under Interface\AddOns on /reload, switched-off
-- addons included, so large voice packs can freeze it for half a minute. An addon cannot count files,
-- so this times the reload and reads each pack's count off its .toc.
SlowReload = {
    -- Seconds.
    SLOW = 5,
    -- Seconds. Longer than this, the computer's clock was changed.
    LONGEST = 600,
    -- With fewer voice files than this in all, something else is slow.
    FEWEST_FILES = 20000,
    DELAY = 5,
    NAMED = 3,
}

-- time(), not GetTime or GetTimePreciseSec: it is the computer's clock, so a reload cannot restart
-- it, and it is not held at the last drawn frame's value. Whole seconds are enough here.
local loadedAt = time()

local function Saved()
    local global = Addon.db.global
    if type(global.SlowReload) ~= "table" then global.SlowReload = {} end
    return global.SlowReload
end

--- Seconds the reload took, or nil where the saved time cannot be trusted.
function SlowReload:Elapsed(leftAt)
    if type(leftAt) ~= "number" then return nil end
    local elapsed = loadedAt - leftAt
    if elapsed < 0 or elapsed > self.LONGEST then return nil end
    return elapsed
end

--- Spoken Manager can keep a pack's voice files outside AddOns, and the .toc says the same either
--- way. Not through SoundUtils, which may find the clip in the other place.
local function InAddOns(folder, clip)
    if clip == "" then return true end
    local willPlay, handle = PlaySoundFile("Interface\\AddOns\\" .. folder .. "\\" .. clip, "Master")
    if willPlay and handle then StopSound(handle) end
    return willPlay and true or false
end

--- The voice packs with files in AddOns, most files first, and their files in all. A pack built
--- before the count was written has none and is left out.
function SlowReload:Packs()
    local packs, total = {}, 0
    for i = 1, GetNumAddOns() do
        local folder = GetAddOnInfo(i)
        local files = tonumber(GetAddOnMetadata(i, "X-Spoken-Files") or "")
        if files and InAddOns(folder, GetAddOnMetadata(i, "X-Spoken-FirstFile") or "") then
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

function SlowReload:Message(packs)
    local lines = {}
    for i = 1, math.min(self.NAMED, #packs) do
        local files = packs[i].files
        lines[i] = format(L.SLOW_RELOAD_PACK_FMT, Addon:Title(packs[i].folder),
            BreakUpLargeNumbers and BreakUpLargeNumbers(files) or tostring(files))
    end
    return format(L.SLOW_RELOAD_FMT, self.SLOW, table.concat(lines, "\n"))
end

function SlowReload:Warn()
    -- With sound off no file plays, so files kept outside AddOns cannot be told from the rest.
    if SoundUtils:WhyInaudible("Master") then return end
    local packs, total = self:Packs()
    if total < self.FEWEST_FILES then return end
    Saved().told = true
    SpokenLayout.Confirm(self:Message(packs), L.SLOW_RELOAD_HIDE, OKAY, function() Saved().hide = true end)
end

function SlowReload:WarnOutOfCombat()
    if InCombatLockdown and InCombatLockdown() then
        SpokenLayout.AfterCombat(function() SlowReload:WarnOutOfCombat() end)
        return
    end
    self:Warn()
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
    C_Timer.After(self.DELAY, function() SlowReload:WarnOutOfCombat() end)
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
