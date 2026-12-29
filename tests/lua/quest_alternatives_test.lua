local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local Expect, Failures = require("queue_helpers").Expecter(stub.print)

local function Setup(completed, callback)
    stub.ResetTimers()
    local ns = {}
    assert(loadfile(here .. "/../../addons/Spoken_Quests/QuestAlternatives.lua"))("Spoken_Quests", ns)
    local alternatives = ns.QuestAlternatives
    alternatives.Start(function() return completed end, function(mask) return mask.races ~= 2 end, callback)
    return alternatives
end

local corrected, reads = nil, 0
local broken, failedRegistration = true, false
local relationships = {
    [10] = { 11 },
    [11] = { 10 },
    [20] = { 21, 22, 23, 24, 25, 26, 27 },
    [21] = { 20, 28 },
    [22] = { 20 },
    [23] = { 20 },
    [24] = { 20 },
    [25] = { 20 },
    [26] = { 20 },
    [28] = { 21 },
}
_G.GetLibQuestieDB = function(version, addon)
    if version ~= 6 or addon ~= "Spoken_Quests" then return end
    return {
        Quest = {
            exclusiveTo = function(id)
                reads = reads + 1
                if broken and id == 10 then error("provider unavailable") end
                return relationships[id]
            end,
            name = function() error("title unavailable") end,
            requiredRaces = function(id) return id == 25 and 2 or 0 end,
            requiredClasses = function(id)
                if broken and id == 26 then error("class data unavailable") end
            end,
            questFlags = function(id) return ({ [21] = 65536, [22] = 4096, [23] = 32768 })[id] end,
            specialFlags = function(id) if id == 24 then return 1 end end,
        },
        RegisterCorrectionsChangedCallback = function(_, fn)
            if failedRegistration then error("callbacks unavailable") end
            corrected = fn
        end,
    }
end

local completed, updates = { [10] = true, [20] = true }, {}
for id = 1000, 1500 do completed[id] = true end
local alternatives = Setup(completed, function(ids) updates[#updates + 1] = ids end)
stub.Advance(0.5)
Expect("a failed source lookup does not abort the batch", alternatives.found[21], true)
Expect("auto-complete alone does not make a quest repeatable", alternatives.found[21], true)
Expect("daily, weekly and repeatable alternatives are skipped",
    alternatives.found[22] or alternatives.found[23] or alternatives.found[24], nil)
Expect("ineligible, failed, one-way and transitive relations stay closed",
    alternatives.found[25] or alternatives.found[26] or alternatives.found[27] or alternatives.found[28], nil)
Expect("alternatives do not create completion flags", completed[21], nil)
Expect("provider title errors leave the normal title fallback available", alternatives.Title(21), nil)
local before = reads
corrected({ Item = true })
stub.Advance(0.5)
Expect("unrelated corrections do not rebuild", reads, before)

broken = false
corrected({ Quest = true })
stub.Advance(0.5)
Expect("a later scan succeeds after a provider error", alternatives.found[11], true)
Expect("a recovered eligibility lookup opens the alternative", alternatives.found[26], true)
completed[20] = nil
alternatives.Schedule()
stub.Advance(0.5)
Expect("a choice closes when the game's source completion clears", alternatives.found[21], nil)
Expect("the change notifies the visible row", updates[#updates][21], true)

failedRegistration = true
alternatives = Setup(completed, function() end)
stub.Advance(0.5)
Expect("a failed correction subscription still allows discovery", alternatives.found[11], true)

_G.GetLibQuestieDB = function() error("library unavailable") end
alternatives = Setup(completed, function() end)
stub.Advance(0.5)
Expect("a failed library lookup leaves the optional feature empty", next(alternatives.found), nil)

if Failures() > 0 then os.exit(1) end
stub.print("\nAll quest alternatives tests passed")
