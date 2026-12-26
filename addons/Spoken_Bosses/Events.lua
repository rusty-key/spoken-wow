local _, Bosses = ...

-- The bosses' tab in Azeroth's Compendium is registered once the world is up, as the other
-- modules' are; the window itself is built the first time it is opened. A boss is met when its
-- fight starts or is won, or, where its fight may start no encounter, when it dies after it was targeted
-- or came into view.
local frame = CreateFrame("Frame")
local initialized
frame:RegisterEvent("ADDON_LOADED")
frame:RegisterEvent("PLAYER_ENTERING_WORLD")
frame:RegisterEvent("ENCOUNTER_START")
frame:RegisterEvent("ENCOUNTER_END")
frame:RegisterEvent("BOSS_KILL")
frame:RegisterEvent("PLAYER_TARGET_CHANGED")
frame:RegisterEvent("NAME_PLATE_UNIT_ADDED")

-- World bosses only need target and nameplate watching outside instances; instanced bosses fire
-- ENCOUNTER_END and BOSS_KILL.
local function SyncWorldBossEvents(self)
	if IsInInstance and Spoken.NotSecret((IsInInstance())) then
		self:UnregisterEvent("PLAYER_TARGET_CHANGED")
		self:UnregisterEvent("NAME_PLATE_UNIT_ADDED")
	else
		self:RegisterEvent("PLAYER_TARGET_CHANGED")
		self:RegisterEvent("NAME_PLATE_UNIT_ADDED")
		-- A reload mid-fight keeps the target without a change to report.
		Bosses:UnitSeen()
	end
end

frame:SetScript("OnEvent", function(self, event, arg1, _, _, _, arg5)
	if event == "ADDON_LOADED" then
		-- Every addon's load fires this; the saved variables are read when this one's does.
		if arg1 == "Spoken_Bosses" then
			Bosses:ApplyContent()
			Bosses:InitDB()
			Bosses:SetupStories()
			self:UnregisterEvent("ADDON_LOADED")
		end
	elseif event == "ENCOUNTER_START" then
		Bosses:FoundEncounter(arg1)
	elseif event == "ENCOUNTER_END" then
		-- encounterID, name, difficulty, group size, success (1 when the boss died).
		Bosses:EncounterEnded(arg1, arg5)
	elseif event == "BOSS_KILL" then
		-- Forever reports a won dungeon fight as ENCOUNTER_END with success 0; this event names the kill.
		Bosses:EncounterEnded(arg1, 1)
	elseif event == "PLAYER_TARGET_CHANGED" then
		Bosses:UnitSeen()
	elseif event == "NAME_PLATE_UNIT_ADDED" then
		Bosses:UnitSeen(arg1)
	else
		if not initialized then
			initialized = true
			if Bosses.SetupBosses then Bosses:SetupBosses() end
			if Bosses.SetupOptions then Bosses:SetupOptions() end
		end
		SyncWorldBossEvents(self)
	end
end)
