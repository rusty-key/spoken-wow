-- Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

local now = 1000000
_G.time = function() return now end

local function Pack(folder, files, extra)
    local entry = { folder = folder, title = folder .. " Title", meta = {
        ["X-Spoken-Files"] = files and tostring(files), ["X-Spoken-FirstFile"] = files and "Sounds\\1\\01.ogg" } }
    for key, value in pairs(extra or {}) do entry[key] = value end
    return entry
end
local PACKS = {
    Pack("Small", 1515), Pack("Big", 22000), Pack("Off", 17000, { loadable = false, reason = "DISABLED" }),
    Pack("Middle", 5000), Pack("Old", nil), { folder = "SomeAddon" },
}

local env
--- The addon's files load, then the world is entered; `kind` is "login" or "reload".
local function Enter(kind)
    _G.Spoken, _G.SpokenEnv = nil, nil
    stub.ResetFrames(); stub.ResetTimers(); stub.ResetUIActions()
    env = stub.LoadSpoken(SPOKEN)
    stub.FireEvent("PLAYER_ENTERING_WORLD", kind == "login", kind == "reload")
    stub.Advance(30)
end

local function Reload(seconds)
    now = now + 500
    stub.Logout()
    now = now + seconds
    Enter("reload")
end

local function Fresh(addons)
    _G.SpokenSettings = { global = { Welcomed = true } }
    stub.SetClient("16001"); stub.ResetSound(); stub.SetLocale("enUS")
    stub.SetAddOns(addons or PACKS)
    Enter("login")
end

local function Shown()
    for _, popup in ipairs(stub.popups) do
        if popup.key == "SPOKEN_LAYOUT_CONFIRM" and popup.args[1]:find("reloads", 1, true) then return popup end
    end
end
local function Says(text) local p = Shown() return p ~= nil and p.args[1]:find(text, 1, true) ~= nil end

---------------------------------------------------------------- when it shows
Fresh()
Expect("a login says nothing", Shown(), nil)
Reload(20)
Expect("one slow reload says nothing", Shown(), nil)
Reload(20)
Expect("a second in a row shows the message", Shown() ~= nil, true)
Expect("...with the pack with the most files", Says("Big Title: 22000 files"), true)
Expect("...a pack switched off too: its files are still walked", Says("Off Title: 17000 files"), true)
Expect("...three at most", Says("Small Title"), false)
Expect("...the biggest first", Says("Big Title: 22000 files\nOff Title: 17000 files\nMiddle Title: 5000 files"), true)
Expect("...not a pack built before the count", Says("Old Title"), false)
Expect("...and where to read how to move the files by hand", Says("see spoken.quest/reload."), true)
local justify
local frame = { text = { SetJustifyH = function(_, value) justify = value end } }
Shown().dialog.OnShow(frame)
Expect("...its list left-aligned", justify, "LEFT")
Shown().dialog.OnHide(frame)
Expect("...and the shared popup centred again as it closes", justify, "CENTER")
Reload(20)
Expect("once a session, which a reload does not end", Shown(), nil)
stub.Logout(); now = now + 20; Enter("login")
Expect("a slow login says nothing", Shown(), nil)
Reload(20)
Expect("a new session shows it again", Shown() ~= nil, true)

Fresh()
Reload(20); Reload(2); Reload(20)
Expect("a quick reload in between starts the count again", Shown(), nil)
Fresh()
Reload(5); Reload(5)
Expect("five seconds is not over five", Shown(), nil)
Reload(6); Reload(6)
Expect("...six is", Shown() ~= nil, true)

---------------------------------------------------------------- a clock that cannot be trusted
Fresh()
Reload(-3600); Reload(-3600)
Expect("a clock set back says nothing", Shown(), nil)
Fresh()
Reload(7200); Reload(7200)
Expect("a clock set forward says nothing", Shown(), nil)

---------------------------------------------------------------- a loading screen
Fresh()
Reload(20)
stub.FireEvent("PLAYER_ENTERING_WORLD", false, false)
stub.Advance(30)
Expect("a loading screen is not a reload", Shown(), nil)

---------------------------------------------------------------- Don't Show Again
Fresh()
Reload(20); Reload(20)
Shown().dialog.OnAccept()
stub.Logout(); now = now + 60; Enter("login")
Reload(20); Reload(20)
Expect("Don't Show Again holds in later sessions", Shown(), nil)

---------------------------------------------------------------- few files in AddOns
Fresh({ Pack("Small", 1515) })
Reload(20); Reload(20)
Expect("few voice files are not blamed", Shown(), nil)

local function Outside(...)
    for _, folder in ipairs({ ... }) do
        stub.world.missing["Interface\\AddOns\\" .. folder .. "\\Sounds\\1\\01.ogg"] = true
    end
end
Fresh({ Pack("Big", 22000), Pack("Moved", 70000) })
Outside("Moved")
Reload(20); Reload(20)
Expect("a pack whose files are kept outside AddOns is not named", Says("Moved Title"), false)
Expect("...the one still inside is", Says("Big Title"), true)
Expect("...and no probe is left playing", #stub.world.stopped > 0, true)
Fresh({ Pack("Big", 22000), Pack("Moved", 70000) })
Outside("Moved", "Big")
Reload(20); Reload(20)
Expect("with every pack outside, nothing is blamed", Shown(), nil)

Fresh()
stub.world.cvars.Sound_EnableAllSound = "0"
Reload(20); Reload(20)
Expect("with sound off the files cannot be looked for, so nothing is said", Shown(), nil)
stub.world.cvars.Sound_EnableAllSound = "1"
Reload(20)
Expect("...and the next slow reload with it on says so", Shown() ~= nil, true)

---------------------------------------------------------------- combat
Fresh()
Reload(20)
_G.InCombatLockdown = function() return true end
Reload(20)
Expect("nothing opens in combat", Shown(), nil)
_G.InCombatLockdown = function() return false end
stub.FireEvent("PLAYER_REGEN_ENABLED")
Expect("...it opens once combat ends", Shown() ~= nil, true)
_G.InCombatLockdown = nil

---------------------------------------------------------------- the controller UI
local function ChatLine()
    for _, line in ipairs(stub.chat) do
        if line:find("reloads", 1, true) then return line end
    end
end
_G.InputUtil = { IsGamepadUIEnabled = function() return true end }
Fresh()
Reload(20); Reload(20)
Expect("under the controller UI no window opens", Shown(), nil)
Expect("...nor Spoken's own", _G.SpokenLayoutPrompt, nil)
Expect("...chat names the packs", (ChatLine() or ""):find("Big Title: 22000 files", 1, true) ~= nil, true)
local function Click(link) _G.SetItemRef((ChatLine() or ""):match("|H(addon:Spoken:" .. link .. ")|h") or "", "", "LeftButton", _G.DEFAULT_CHAT_FRAME) end
local copied
env.Spoken.ShowContribution = function(_, url) copied = url end
Click("slow%-reload%-guide")
Expect("...and links the steps by hand", copied, "https://spoken.quest/reload")
Click("slow%-reload%-hide")
stub.Logout(); now = now + 60; Enter("login")
Reload(20); Reload(20)
Expect("...and its Don't Show Again link holds in later sessions", ChatLine(), nil)
_G.InputUtil = nil

stub.ResetAddOns()
if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll slow reload tests passed")
