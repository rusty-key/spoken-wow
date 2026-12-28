-- Spoken Developer's load recorder (Load.lua): `/spoken log load <label>` keeps what each /reload
-- takes and what Spoken's addons hold after it, to compare two builds. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local SPOKEN = here .. "/../../addons/Spoken/"
local DEVELOPER = here .. "/../../addons/Spoken_Developer/"
local Expect, Failures = H.Expecter(print)

local wall, precise = 1000000, 5000
_G.time = function() return wall end
_G.GetTimePreciseSec = function() return precise end
local memory = { Spoken = 1024, Spoken_Quests = 10240, Spoken_Readables = 1024, SomeAddon = 99999 }
local measured = {}
_G.UpdateAddOnMemoryUsage = function() measured = {}; for k, v in pairs(memory) do measured[k] = v end end
_G.GetAddOnMemoryUsage = function(name) return measured[name] or 0 end

local said
local Dev
--- The addons load over the saved variables kept, then the world is entered.
local function Enter(isReload, text)
    local saved = _G.SpokenDeveloperDB
    _G.Spoken, _G.SpokenEnv = nil, nil
    _G.SpokenSettings = { global = { Welcomed = true }, profileKeys = {},
        profiles = { Default = { Language = { Text = text } } } }
    stub.ResetFrames(); stub.ResetTimers()
    stub.LoadSpoken(SPOKEN)
    Dev = stub.LoadDeveloper(DEVELOPER)
    if saved then
        _G.SpokenDeveloperDB = saved
        stub.FireEvent("ADDON_LOADED", "Spoken_Developer")
    end
    said = {}
    function Dev:Print(message, ...)
        table.insert(said, select("#", ...) > 0 and string.format(message, ...) or message)
    end
    stub.FireEvent("PLAYER_ENTERING_WORLD", not isReload, isReload)
end

local function Command(text) said = {}; Dev:Command(text) end
local function Said(text)
    for _, line in ipairs(said) do if line:find(text, 1, true) then return true end end
    return false
end
--- A /reload whose loading screen takes `seconds`; `clock` false where the precise clock restarts.
local function Reload(seconds, text, clock)
    stub.FireEvent("PLAYER_LOGOUT")
    wall = wall + math.floor(seconds + 0.5)
    precise = clock == false and 1 or precise + seconds
    Enter(true, text)
    stub.Advance(10)
end

stub.SetClient("16001"); stub.ResetSound(); stub.SetLocale("enUS"); stub.SetAddOns({})
_G.SpokenDeveloperDB = nil
Enter(false)

Reload(4)
Expect("nothing is recorded until it is asked for", #said, 0)
Command("load")
Expect("...and the summary says how to start", Said("/spoken log load <label>"), true)

Command("load Before")
Expect("a label starts it", Said('"before"'), true)
Reload(4.25)
Expect("a reload says its time", Said("4.25 s"), true)
Expect("...and what Spoken's own addons hold, no other's", Said("12.0 MB"), true)
Reload(6.5); Reload(4.75)
Command("load")
Expect("the summary gives the runs", Said("4.25, 6.50, 4.75"), true)
Expect("...and their median", Said("median 4.75 s"), true)
Expect("...under the label, the client and the Text Language", Said("before, 1.60"), true)
Expect("...", Said("enUS: "), true)

memory.Spoken_Quests = 20480
Reload(5, "esES")
Command("load")
Expect("another Text Language is a line of its own", Said("esES: 1 run"), true)
Expect("...with its own memory", Said("22.0 MB"), true)
Expect("...the first kept", Said("enUS: 3 runs"), true)
Command("load after")
Reload(5, "esES")
Command("load")
Expect("another label too", Said("after, 1.60"), true)
Expect("...beside the first", Said("before, 1.60"), true)

Reload(7.4, "esES", false)
Expect("a precise clock the reload restarts gives way to the computer's", Said("7.00 s"), true)

local runs = #_G.SpokenDeveloperDB.load.runs
Enter(false); stub.Advance(10)
Expect("a login is no reload, and is not timed", #_G.SpokenDeveloperDB.load.runs, runs)
stub.FireEvent("PLAYER_LOGOUT")
wall, precise = wall + 9000, precise + 9000
Enter(false); stub.Advance(10)
Reload(5)
Expect("...nor the time away before one", Said("5.00 s"), true)

Command("load off")
runs = #_G.SpokenDeveloperDB.load.runs
Reload(5)
Expect("turned off, it records nothing", #_G.SpokenDeveloperDB.load.runs, runs)
Command("load")
Expect("...and keeps what it has", Said("before, 1.60"), true)
Command("load clear")
Expect("cleared, it holds none", #_G.SpokenDeveloperDB.load.runs, 0)

if Failures() > 0 then print(Failures() .. " failure(s)"); os.exit(1) end
print("\nAll load recorder tests passed")
