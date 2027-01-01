local _, Stories = ...

-- The story lines said, yelled and acted around the player, the player's own among them.

local L = Stories.L

local KINDS = { CHAT_MSG_SAY = "say", CHAT_MSG_YELL = "yell", CHAT_MSG_EMOTE = "emote" }

-- The line of an emote: the next one in the story its player is telling, or the one Tell just sent, as
-- most stories begin with an emote and nobody has the turn yet.
local function Emote(turns, guid, text, own)
	local telling, line = turns:See(GetTime(), guid, text)
	if telling then
		turns:Speaks(Stories.ReadingTime(line))
		return telling, line
	end
	if own then return Stories:SentLine(text) end
end

-- An answer the game hides is a no.
local function IsFriendly(guid)
	local account = Spoken.NotSecret(C_BattleNet.GetAccountInfoByGUID(guid))
	return Spoken.NotSecret(C_FriendList.IsFriend(guid)) or (account and Spoken.NotSecret(account.isFriend))
		or Spoken.NotSecret(IsGuildMember(guid)) or Spoken.NotSecret(C_PartyInfo.IsGUIDInGroup(guid)) or false
end

function Stories:Hears(guid)
	local hear = self:Settings().hear
	return hear == nil or (hear == "friends" and IsFriendly(guid))
end

function Stories:IsMuted(guid)
	return self:Settings().muted[guid] ~= nil or Spoken.NotSecret(C_FriendList.IsIgnoredByGuid(guid)) == true
end

--- Never plays the stories `guid`, called `name`, tells again, and stops the one they are telling.
function Stories:Mute(guid, name)
	self:Settings().muted[guid] = name
	self:Turns():Drop(guid)
	local theirs = {}
	for _, clip in ipairs(Spoken:GetQueue()) do
		if clip.teller == guid then table.insert(theirs, clip) end
	end
	for _, clip in ipairs(theirs) do self.source:Remove(clip) end
	print("|cff66bbffSpoken:|r " .. L.MUTED_FMT:format(name))
	self:Changed()
	self:RefreshOptions()
end

function Stories:Unmute(guid)
	self:Settings().muted[guid] = nil
end

local MUTE = {
	id = "mute",
	icon = [[Interface\Common\VoiceChat-Muted]],
	label = L.MUTE,
	anchor = "topright",
	tooltip = function(tooltip) tooltip:SetText(L.MUTE) end,
	onClick = function(clip) Stories:Mute(clip.teller, clip.present.header) end,
}

-- Whether Spoken reads, or is about to read, something other than a story.
local function IsReadingElse()
	for _, queued in ipairs(Spoken:GetQueue()) do
		if queued.source ~= Stories.source then return true end
	end
	return false
end

--- Plays the line if it is one and this is the time and place for it. Returns whether it is played.
function Stories:Listen(kind, text, sender, guid, own)
	local turns = self:Turns()
	if kind ~= "emote" and not turns:Knows(GetTime(), guid, text) then return false end
	if not Spoken:IsPartOn("stories") or self:Blocked() or (not own and self:IsMuted(guid)) then return false end
	-- The realm goes: "Grubnak-Realm" is Grubnak to those who hear the story.
	local name = sender and sender:match("^[^-]+") or ""
	local telling, line, clip, again
	if kind == "emote" then
		telling, line = Emote(turns, guid, text, own)
		if not telling then return false end
		clip = self:Clip(telling, line, nil, name)
	else
		telling, line, again = turns:Hear(GetTime(), guid, name, text, kind, own)
		if not telling then
			if line then Spoken:Log("stories", "line from %s not played: %s", name, line) end
			return false
		end
		clip = self:Clip(telling, line, self:VoiceOf(guid), name)
		turns:Speaks(clip.length)
	end
	-- The story still holds the fire: the player's own Tell waits for it, as the others hear it.
	if again or not own and (not self:Hears(guid) or IsReadingElse()) then return true end
	if not own then
		clip.teller = guid
		clip.present.actions = { MUTE }
	end
	-- Low, as gossip is: a stranger's story waits for nothing of the player's and is dropped for all of it.
	clip.priority = own and "normal" or "low"
	-- Marked as it starts, as the queue may yet drop it unheard.
	clip.startCallback = function() turns:Played(GetTime(), guid, telling, line) end
	-- Words alone are worth a place in the queue only where the narrator shows them.
	if not clip.textOnly or Spoken:ShowsNarratorFor("stories") then self.source:Enqueue(clip, own) end
	-- The others near heard it, whatever this queue does with it.
	if own then turns:Played(GetTime(), guid, telling, line) end
	return true
end

function Stories:OnChat(event, text, sender, guid)
	text, sender, guid = Spoken.NotSecret(text), Spoken.NotSecret(sender), Spoken.NotSecret(guid)
	if not text or not guid then return end
	local own = guid == Spoken.NotSecret(UnitGUID("player"))
	-- The game may slur or mask the words on their way, and messages come back in the order they were sent.
	if own and self.sent and self.sent.event == event then text = self.sent.line.text end
	local played = self:Listen(KINDS[event], text, sender, guid, own)
	if own then self:CameBack(event, text, played) end
end

local frame = CreateFrame("Frame")
frame:RegisterEvent("ADDON_LOADED")
frame:RegisterEvent("PLAYER_ENTERING_WORLD")
frame:SetScript("OnEvent", function(self, event, arg1, sender, _, _, _, _, _, _, _, _, _, guid)
	if event == "ADDON_LOADED" then
		if arg1 ~= "Spoken_Stories" then return end
		self:UnregisterEvent("ADDON_LOADED")
		-- An export of no stories: nothing to tell, hear or set.
		if not Stories:HasStories() then return self:UnregisterEvent("PLAYER_ENTERING_WORLD") end
		Stories:Setup()
		for chat in pairs(KINDS) do self:RegisterEvent(chat) end
		self:RegisterEvent("PLAYER_REGEN_DISABLED")
		self:RegisterEvent("ZONE_CHANGED_NEW_AREA")
	elseif event == "PLAYER_ENTERING_WORLD" then
		Stories:CountPacks()
		Stories:SetupTab()
		Stories:SetupOptions()
	elseif event == "ZONE_CHANGED_NEW_AREA" then
		Stories:Changed()
	elseif event == "PLAYER_REGEN_DISABLED" then
		Stories.source:StopAll()
	else
		Stories:OnChat(event, arg1, sender, guid)
	end
end)
