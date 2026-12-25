-- An on/off setting another addon has Spoken ask about once (Spoken:SuggestOption): a window of
-- its own, or a box in the welcome window.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local SPOKEN = here .. "/../../addons/Spoken/"

stub.SetClient("16001"); stub.ResetSound(); stub.ResetTimers(); stub.ResetFrames()
stub.settingsCategories = {}; stub.ldbObjects = {}; stub.dbIcons = {}
_G.UISpecialFrames = _G.UISpecialFrames or {}
local combat = false
_G.InCombatLockdown = function() return combat end
local env = stub.LoadSpoken(SPOKEN)
env.Addon.db.global.Welcomed = true
env.Addon:Enable()
local Spoken, Offer, Welcome = _G.Spoken, env.OptionOffer, env.Welcome

local available, on = false, false
Spoken:SuggestOption("barks", { title = "Greetings", text = "Why.", accept = "Use Every One Of These Voices", decline = "Keep",
    isAvailable = function() return available end,
    isOn = function() return on end,
    set = function(value) on = value end })

local function Asked() return (env.Addon.db.global.SuggestedOptions or {}).barks end
local function Shown() return (Offer.frame and Offer.frame:IsShown()) or false end
local function PacksLoaded()
    env.Callbacks:Fire("VOICE_PACKS_LOADED")
    stub.Advance(5)
end
local function Click(button) button:GetScript("OnClick")(button) end
local function Forget()
    if Offer.frame then Offer.frame:Hide() end
    stub.Advance(10)
    env.Addon.db.global.SuggestedOptions = nil
    on = false
end

stub.Advance(5)
Expect("an option not available is not offered", Shown(), false)
Expect("...nor marked asked", Asked(), nil)

available = true
PacksLoaded()
Expect("once available, it is offered", Shown(), true)
Expect("...and marked asked", Asked(), true)
Expect("a long label widens its button", Offer.accept:GetWidth() >= Offer.accept:GetTextWidth() + 20, true)
-- A yes-or-no question, not a page: no wider or taller than what it holds.
Expect("the window is sized to a question, not to the welcome window",
    Offer.frame:GetWidth() <= 480 and Offer.frame:GetHeight() <= 220, true)
Click(Offer.accept)
Expect("accepting turns it on", on, true)
Expect("...and closes the window", Shown(), false)
on = false
PacksLoaded()
Expect("it is asked once", Shown(), false)

Forget()
PacksLoaded()
Click(Offer.decline)
Expect("declining leaves it off", on, false)
Expect("...and closes the window", Shown(), false)
PacksLoaded()
Expect("...for good", Shown(), false)

Forget()
on = true
PacksLoaded()
Expect("an option already on is not offered", Shown(), false)
on = false
PacksLoaded()
Expect("...nor once it is turned off again", Shown(), false)

Forget()
combat = true
PacksLoaded()
Expect("in combat the window waits", Shown(), false)
Expect("...and is not marked asked before it shows", Asked(), nil)
combat = false
stub.FireEvent("PLAYER_REGEN_ENABLED")
stub.Advance(1)
Expect("...and opens after combat", Shown(), true)

Forget()
Spoken:RegisterNarrator("scroll", { addon = "ScrollAddon", title = "Scroll", description = "Words.", Update = function() end })
available = false
Spoken:SuggestNarrator("scroll")
stub.Advance(5)
available = true
PacksLoaded()
Expect("it waits while a narrator offer is open", Shown(), false)
env.NarratorOffer.frame:Hide()
stub.Advance(6)
Expect("...and opens once that closes", Shown(), true)
Spoken:RegisterNarrator("late", { addon = "ScrollAddon", title = "Late", description = "Words.", Update = function() end })
Spoken:SuggestNarrator("late")
stub.Advance(3)
Expect("a narrator offered meanwhile waits for it in turn", env.NarratorOffer.frame:IsShown(), false)
Offer.frame:Hide()
stub.Advance(6)
Expect("...and then opens", env.NarratorOffer.frame:IsShown(), true)
env.NarratorOffer.frame:Hide()

-- A first login: the welcome window holds the choice.
Forget()
env.Addon.db.global.Welcomed = nil
Welcome:Show()
local box = Welcome.options.barks
PacksLoaded()
Expect("the welcome window carries the box, unticked", box:IsShown() and not box:GetChecked(), true)
Expect("...and no offer window opens over it", Shown(), false)
-- The window scrolls: a row under the styles is off a small screen, unseen.
Expect("the box is above the styles, in view as the window opens",
    box.layoutRow.line < Welcome.styles[1].layoutRow.line, true)
Welcome.frame:Hide()
Expect("closing the welcome counts as asked", Asked(), true)
PacksLoaded()
Expect("...so no window follows", Shown(), false)

on = true
Welcome:Show()
Expect("reopened after accepting, the box is ticked", box:GetChecked() and true or false, true)
Welcome.frame:Hide()

Forget()
available = false
Welcome:Show()
Expect("with nothing to offer the box is hidden", box:IsShown(), false)
Welcome.frame:Hide()
Expect("...and closing does not count as asked", Asked(), nil)

if Failures() > 0 then print(string.format("\n%d failure(s)", Failures())); os.exit(1) end
