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
    history.Start(catalog or {}, function(ids) updates[#updates + 1] = ids end)
    return history, updates
end

_G.C_QuestLog = { GetAllCompletedQuestIDs = function()
    local ids = { 10, 10, -3, "90", 1.5 }
    for i = 1, 502 do ids[#ids + 1] = 1000 + i end
    return ids
end }
local history, updates = Setup()
history.EnterWorld()
Expect("a large native snapshot yields before finishing", history.completed[1502], nil)
stub.Advance(0.5)
Expect("large snapshots finish in batches", history.completed[1502], true)
Expect("a native snapshot refreshes the UI once", #updates, 1)
Expect("malformed IDs are ignored", history.completed[-3] or history.completed["90"] or history.completed[1.5], nil)
stub.Advance(5)
Expect("an identical re-scan does not refresh", #updates, 1)
history.TurnedIn(17)
history.TurnedIn(17)
Expect("live turn-ins update the session exactly once", #updates, 2)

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

local ids = {}
for i = 1000, 1500 do ids[#ids + 1] = i end
_G.C_QuestLog = { GetAllCompletedQuestIDs = function() return ids end }
history = Setup()
history.EnterWorld()
history.TurnedIn(10)
stub.Advance(0.5)
Expect("turn-ins during a scan survive the older game snapshot", history.IsCompleted(10), true)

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
