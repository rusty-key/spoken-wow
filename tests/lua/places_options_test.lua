-- The Places module's settings page, nested under Spoken's and laid out by Spoken's
-- UI/Layout.lua, so the pages read alike. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local print = stub.print
local PLACES = here .. "/../../addons/Spoken_Places/"
local SPOKEN = here .. "/../../addons/Spoken/"
local Expect, Failures = H.Expecter(print)

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
stub.settingsCategories = {}
local env = stub.LoadSpoken(SPOKEN)
env.Addon:Enable()
local Z = H.NewZoneLore()
for _, file in ipairs({ "UI/Options" }) do
    assert(loadfile(PLACES .. file .. ".lua"))("Spoken_Places", Z)
end
Z:SetupOptions()

local registered
for _, category in ipairs(stub.settingsCategories) do
    if category.name == "Places" then registered = category end
end
Expect("the page is registered as a settings category", registered ~= nil, true)
Expect("...nested under Spoken's", registered and registered.parent and registered.parent.name, "Spoken")

-- The rows live in the scroller's content frame, not on the panel: the settings canvas
-- neither scrolls nor clips, so a panel with more rows than fit draws over the world.
local content = Z.optionsPanel.content
local rows, headings = {}, {}
-- Only what is laid out: a section with nothing to show is never placed.
local hidden = {}
for _, child in ipairs(content.children) do
    if child.layoutHeading and child.layoutY == nil then
        table.insert(hidden, child.text)
    elseif child.layoutHeading then
        table.insert(headings, { y = child.layoutY, height = child.layoutHeight, text = child.text })
    elseif child.layoutHeight and child.layoutY then
        table.insert(rows, { y = child.layoutY, height = child.layoutHeight, anchor = child.anchor and child.anchor.y,
            dropdown = child.layoutDropdown and child:GetHeight() })
    end
end

Expect("every section is there", table.getn(headings), 4)
-- No minimap section: the player's one button is the one a player sees.
local names = {}
for _, heading in ipairs(headings) do table.insert(names, heading.text) end
Expect("...in order", table.concat(names, "|"), "When to Read|Stories|Voice Packs|Reading History")
do
    local language
    for _, entry in ipairs(Z.optionsPanel.layout.entries) do
        if entry.label == Z.L.OPT_LANGUAGE then language = entry.frame end
    end
    Expect("Text Language waits while English is the only one: a menu of one chooses nothing",
        language ~= nil and language.layoutRow.shown, false)
end
Expect("and every setting", table.getn(rows) >= 9, true)

local function Distinct(values)
    local seen, count = {}, 0
    for _, value in ipairs(values) do
        local key = string.format("%.1f", value)
        if not seen[key] then seen[key] = true; count = count + 1 end
    end
    return count
end

-- The same two invariants the player's panel holds to. An indented row is a row, so its
-- own spacing is measured the same way; only its left edge moves.
local gaps = {}
for index = 2, table.getn(rows) do
    local previous = rows[index - 1]
    -- Two settings side by side share one line: there is no gap between them to measure.
    local crossesHeading = previous.y == rows[index].y
    for _, heading in ipairs(headings) do
        if heading.y < previous.y and heading.y > rows[index].y then crossesHeading = true end
    end
    if not crossesHeading then
        table.insert(gaps, previous.y - rows[index].y - previous.height)
    end
end
Expect("every row sits the same distance below the one above it", Distinct(gaps), 1)

local headingGaps = {}
for _, heading in ipairs(headings) do
    local above
    for _, row in ipairs(rows) do
        if row.y > heading.y and (not above or row.y < above.y) then above = row end
    end
    if above then table.insert(headingGaps, above.y - heading.y - above.height) end
end
Expect("every section heading the same distance below the section above", Distinct(headingGaps), 1)

local escaped = 0
for _, row in ipairs(rows) do
    if row.dropdown then
        -- The classic dropdown's art is padded, so its frame is taller than the row it is centred on.
        local off = (row.anchor - row.dropdown / 2) - (row.y - row.height / 2)
        if math.abs(off) > 3 then escaped = escaped + 1 end
    elseif row.anchor and (row.anchor > row.y or row.anchor < row.y - row.height) then
        escaped = escaped + 1
    end
end
Expect("no control escapes the row it was given", escaped, 0)

-- Derived from the layout rather than written down, so adding a row cannot leave a
-- section below the reach of the scrollbar.
Expect("the scroller is told how tall the content grew", content.height > 500, true)

-- Read Stories Aloud is the voice itself: off, the stories are text only, and what decides
-- when they are read greys out with it.
do
    local layout = Z.optionsPanel.layout
    local function Row(label)
        for _, entry in ipairs(layout.entries) do if entry.label == label then return entry.frame end end
    end
    local discovery = Row(Z.L.OPT_AUTOPLAY)
    Expect("the voice switch says what it does", Z.L.OPT_PLAY_BUTTON, "Read Stories Aloud")
    Z:Set("voiceEnabled", false); layout:Refresh()
    Expect("...and off, Read Automatically greys out, saying why", discovery and discovery.layoutReason, Z.L.REASON_VOICE)
    Z:Set("voiceEnabled", true); layout:Refresh()
    Expect("...and comes back with it", discovery and discovery.layoutReason, nil)

    -- Forgotten places are read again only by automatic reading, with the voice on. The greeting
    -- and the dungeon stories read the list whatever Read Each Place is.
    local forget = Row(Z.L.OPT_FORGET_PLACES)
    Z:Set("voiceEnabled", false); layout:Refresh()
    Expect("Forget Visited Places greys out with the voice off, saying why", forget and forget.layoutReason,
        Z.L.REASON_VOICE)
    Z:Set("voiceEnabled", true); Z:Set("autoplay", false); layout:Refresh()
    Expect("...and with Read Automatically off", forget and forget.layoutReason, Z.L.REASON_DISCOVERY)
    Z:Set("autoplay", true); Z:Set("autoplayExplored", false); layout:Refresh()
    Expect("...but not with Only When Discovered", forget and forget.layoutReason, nil)
    Z:Set("autoplayExplored", true)

    -- It clears every place at once, so it asks first.
    local forgotten, forgetAll, count = 0, Z.ForgetAutoplayHistory, Z.HeardCount
    Z.ForgetAutoplayHistory = function() forgotten = forgotten + 1 end
    Z.HeardCount = function() return 12 end
    layout:Refresh()
    Expect("the button shows how many places are heard", forget:GetText(), "Forget Visited Places (12)")
    local popups = #stub.popups
    forget:Click()
    Expect("Forget Visited Places asks before forgetting", #stub.popups, popups + 1)
    Expect("...saying how many places it forgets", stub.popups[#stub.popups].args[1],
        "You will forget 12 places.")
    Expect("...with Forget to accept", stub.popups[#stub.popups].dialog.button1, "Forget")
    Expect("...and forgets nothing until answered", forgotten, 0)
    stub.popups[#stub.popups].dialog.OnAccept()
    Expect("...then forgets every place on Yes", forgotten, 1)
    Z.HeardCount = function() return 1 end
    forget:Click()
    Expect("one place is said as one", stub.popups[#stub.popups].args[1], "You will forget 1 place.")
    Z.ForgetAutoplayHistory, Z.HeardCount = forgetAll, count

    -- Settings saved before the dropdown show as the choice that behaves the same.
    local often = Row(Z.L.OPT_AUTOPLAY_OFTEN)
    Expect("Read Each Place is on the page", often ~= nil, true)
    local function Chosen()
        local ticked = {}
        for _, entry in ipairs(stub.OpenDropdown(often)) do
            if entry.checked then table.insert(ticked, entry.text) end
        end
        return table.concat(ticked, "|")
    end
    local offered = {}
    for _, entry in ipairs(stub.OpenDropdown(often)) do table.insert(offered, entry.text) end
    Expect("...offering every choice, with nothing to turn on first", table.concat(offered, "|"),
        "Only When Discovered|Once|Once a Day|Once a Week|Once a Month")
    local DAY = 24 * 3600
    for _, case in ipairs({
        { false, false, 7 * DAY, "Only When Discovered" },
        { true, false, 7 * DAY, "Once" },
        { true, true, DAY, "Once a Day" },
        { false, true, 7 * DAY, "Once a Week" },
        { true, true, 30 * DAY, "Once a Month" },
    }) do
        local explored, every, gap, label = case[1], case[2], case[3], case[4]
        Z:Set("autoplayExplored", explored); Z:Set("autoplayEveryVisit", every)
        Z:Set("autoplayEveryVisitGap", gap)
        Expect("saved settings show as " .. label, Chosen(), label)
        Z:Set("autoplayExplored", not explored); Z:Set("autoplayEveryVisit", not every)
        Z:Set("autoplayEveryVisitGap", gap == DAY and 7 * DAY or DAY)
        stub.PickDropdown(often, label)
        Expect("picking " .. label .. " keeps it", Chosen(), label)
        Expect("...and repeats only where it says so", Z:Get("autoplayEveryVisit"), every)
    end
    Z:Set("autoplay", false); layout:Refresh()
    Expect("Read Each Place greys out with Read Automatically off", often.layoutReason, Z.L.REASON_DISCOVERY)
    Z:Set("autoplay", true); Z:Set("autoplayEveryVisit", false); Z:Set("autoplayExplored", true); layout:Refresh()

    local share = Row(Z.L.OPT_SHARE_HISTORY)
    Expect("a history-sharing checkbox is available", share ~= nil, true)
    Expect("history sharing is disabled by default", Z:SharesHistory(), false)
    share:SetChecked(true)
    share:GetScript("OnClick")(share)
    Expect("the checkbox enables account history", Z:SharesHistory(), true)
    share:SetChecked(false)
    share:GetScript("OnClick")(share)
    Expect("the checkbox can restore per-character history", Z:SharesHistory(), false)
end

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
print("\nAll places options tests passed")
