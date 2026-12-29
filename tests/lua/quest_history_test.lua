local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local Expect, Failures = H.Expecter(print)
local path = here .. "/../../addons/Spoken_Quests/"

local function Setup(catalog)
    stub.ResetTimers()
    local ns = {}
    assert(loadfile(path .. "QuestHistory.lua"))("Spoken_Quests", ns)
    local history, updates = ns.QuestHistory, {}
    history.Start(catalog or {}, function(id) return id ~= 14 end,
        function(ids) updates[#updates + 1] = ids end)
    return history, updates
end

_G.C_QuestLog = { GetAllCompletedQuestIDs = function()
    local ids = { 10, 10, -3, "90", 1.5 }
    for i = 1, 502 do ids[#ids + 1] = 1000 + i end
    return ids
end }
local reads = 0
local function Provider(links)
    return {
        exclusiveTo = function(id)
            reads = reads + 1
            return links[id]
        end,
        questFlags = function(id) return id == 13 and 4096 or 0 end,
        specialFlags = function(id) return id == 15 and 1 or 0 end,
    }
end
local quests = Provider({ [10] = { 11, 14, 18 }, [11] = { 10, 12 }, [12] = { 11 }, [14] = { 10 }, [18] = { 10 } })
_G.GetLibQuestieDB = function(contract, addon)
    if contract == 6 and addon == "Spoken_Quests" then return { Quest = quests } end
end
local history, updates = Setup()
history.EnterWorld()
Expect("a large native snapshot yields before finishing", history.completed[1502], nil)
stub.Advance(0.5)
Expect("large snapshots finish in batches", history.completed[1502], true)
Expect("a native snapshot refreshes the UI once", #updates, 1)
Expect("direct alternatives are available", history.alternatives[11], true)
Expect("alternatives do not unlock choices transitively", history.alternatives[12], nil)
Expect("restricted alternatives are hidden", history.alternatives[14], nil)
Expect("alternatives are never written as completion flags", history.completed[11], nil)
Expect("malformed IDs are ignored", history.completed[-3] or history.completed["90"] or history.completed[1.5], nil)
Expect("a choice can have several eligible alternatives", history.alternatives[18], true)
local firstReads = reads
stub.Advance(5)
Expect("repeated snapshots reuse known choices", reads, firstReads)
Expect("an identical re-scan does not refresh", #updates, 1)
history.TurnedIn(17)
history.TurnedIn(17)
Expect("live turn-ins update the session exactly once", #updates, 2)

_G.GetLibQuestieDB = nil
_G.C_QuestLog = nil
local queries = 0
_G.QueryQuestsCompleted = function() queries = queries + 1 end
_G.GetQuestsCompleted = function(out) out[87491], out[30] = true, false end
history = Setup()
history.EnterWorld()
Expect("legacy history requests data and accepts a populated output table", history.completed[87491], true)
Expect("legacy history ignores a false completion flag", history.completed[30], nil)
Expect("legacy query is requested once", queries, 1)

_G.GetQuestsCompleted = nil
_G.QueryQuestsCompleted = nil
_G.IsQuestFlaggedCompleted = function(id) return id == 32 end
history = Setup({ [32] = {}, [33] = {} })
history.EnterWorld()
Expect("clients without bulk history scan known IDs", history.completed[32], true)
Expect("the per-quest fallback ignores incomplete quests", history.completed[33], nil)
_G.IsQuestFlaggedCompleted = nil
history = Setup()
history.EnterWorld()
Expect("with no game APIs no completion is inferred", next(history.completed), nil)
history.TurnedIn(100)
Expect("live turn-ins still work without a history API", history.completed[100], true)

history = Setup()
history.TurnedIn(8747)
stub.Advance(0.25)
Expect("without QuestieDB no choices are inferred from a quest ID", next(history.alternatives), nil)

local relationships = { [10] = { 11, 12, 13, 14, 15 }, [11] = { 10, 16 }, [13] = { 10 }, [14] = { 10 },
    [15] = { 10 }, [16] = { 11 } }
local corrected
_G.GetLibQuestieDB = function(contract, addon)
    if contract ~= 6 or addon ~= "Spoken_Quests" then return nil end
    return { Quest = Provider(relationships), RegisterCorrectionsChangedCallback = function(owner, fn)
        if owner == addon then corrected = fn end
    end }
end
history = Setup()
history.TurnedIn(10)
stub.Advance(0.25)
Expect("the optional data source supplies reciprocal one-time quest choices", history.alternatives[11], true)
Expect("choices are not followed transitively", history.alternatives[16], nil)
history.TurnedIn(11)
Expect("an actual turn-in reveals its own choices", history.alternatives[16], true)
Expect("one-way exclusions, rotating quests, and restricted alternatives are ignored",
    history.alternatives[12] or history.alternatives[13] or history.alternatives[14] or history.alternatives[15], nil)
relationships[16], relationships[12] = nil, { 10 }
local before = reads
corrected({ Item = true })
stub.Advance(0.1)
Expect("unrelated corrections do not trigger a scan", reads, before)
corrected({ Quest = true })
corrected({ Quest = true })
stub.Advance(0.1)
Expect("a correction can remove an alternative", history.alternatives[16], nil)
Expect("a correction can add an alternative", history.alternatives[12], true)
Expect("corrections leave actual history intact", history.completed[11], true)

local ids = {}
for i = 1000, 1500 do ids[#ids + 1] = i end
_G.C_QuestLog = { GetAllCompletedQuestIDs = function() return ids end }
history = Setup()
history.EnterWorld()
history.TurnedIn(10)
stub.Advance(0.5)
Expect("turn-ins during a batched rebuild reveal choices", history.alternatives[12], true)
_G.GetLibQuestieDB = nil

local current = { 21, 22 }
_G.C_QuestLog = { GetAllCompletedQuestIDs = function() return current end }
history, updates = Setup()
history.EnterWorld()
Expect("the daily is complete before reset", history.IsCompleted(21), true)
current = { 22 }
history.Schedule(0)
stub.Advance(0.25)
Expect("a daily missing from the latest game snapshot stops being completed", history.IsCompleted(21), false)
Expect("a reset invalidates the affected quest row", updates[#updates][21], true)
Expect("a reset preserves unaffected completions", history.IsCompleted(22), true)
current = {}
history.Schedule(0)
stub.Advance(0.25)
Expect("an empty game snapshot clears the last completion", history.IsCompleted(22), false)

if Failures() > 0 then os.exit(1) end
print("\nAll quest history tests passed")
