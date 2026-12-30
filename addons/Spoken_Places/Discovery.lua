-- SpokenPlaces -- which places this character has found, for Azeroth's Compendium's list.
--
-- Azeroth's Compendium opens only the places found and lists the rest greyed out, each count out of
-- all, unless the player turns on Unlock Undiscovered Zones. A place counts as found when either:
--
--   * the client has it explored. Every explored area is drawn on its zone's map as an
--     exploration overlay, and asking which explored areas lie under those overlays
--     (C_MapExplorationInfo.GetExploredAreaIDsAtPosition) names them. That covers everything
--     explored before Spoken Places was installed.
--   * the character has stood in it since. Small places and the cities' districts have no
--     overlay and never count as explored, so every zone change records where the character is
--     (SpokenPlacesCharacter.visited).
--
-- A zone is found when it, or any of its areas, is; a city also when its name is explored on
-- the zone around it (Orgrimmar on Durotar's map). A continent is found only through its zones
-- (Azeroth's Compendium counts them): being on its map, at sea or on a zeppelin, finds nothing. The map scan is done once per zone a session,
-- and the zone the character is in is scanned again whenever the list is drawn, so a discovery
-- shows the next time Azeroth's Compendium is opened.

local ADDON_NAME, SpokenPlaces = ...
local NotSecret = Spoken and Spoken.NotSecret or function(value) return value end

-- Points asked about across each overlay's rectangle, this many a side: an overlay's rectangle
-- can hold a smaller area of its own, which only some points land in.
local SAMPLES = 4

-- What the maps say, read once and kept until something may have changed it (RefreshFound).
local explored = {}       -- [mapID] = { zone = bool, keys = { [areaKey] = true } }
local exploredNames = {}  -- every explored area's name seen in a scan, for the cities

local function Visited()
	return SpokenPlaces:HistorySet("visited")
end

local function VisitKey(mapID, areaKey)
	return areaKey and (mapID .. "/" .. areaKey) or tostring(mapID)
end

-- A city has no exploration overlays of its own, so its name on the parent map is what
-- marks it visited.
local function ShareExploration(mapID, result)
	if not (SpokenPlaces:SharesHistory() and result.zone) then return end
	local visited = Visited()
	visited[VisitKey(mapID)] = true
	for key in pairs(result.keys) do
		visited[VisitKey(mapID, key)] = true
	end
	for cityID in pairs(result.cities) do
		visited[VisitKey(cityID)] = true
	end
end

function SpokenPlaces:ShareCachedExploration()
	for mapID, result in pairs(explored) do
		ShareExploration(mapID, result)
	end
end

--- The explored areas on the map `mapID`, read off its overlays.
local function Scan(mapID)
	local result = { zone = false, keys = {}, cities = {}, why = {} }
	explored[mapID] = result
	local info = C_MapExplorationInfo
	if not (info and info.GetExploredMapTextures and info.GetExploredAreaIDsAtPosition and C_Map.GetMapArtLayers) then
		return result
	end
	local ok, overlays = pcall(info.GetExploredMapTextures, mapID)
	local layers = C_Map.GetMapArtLayers(mapID)
	local layer = layers and layers[1]
	if not ok or not overlays or not layer or layer.layerWidth == 0 then
		return result
	end
	local cityByName = {}
	for cityID, parent in pairs(SpokenPlaces.CityIn or {}) do
		if parent == mapID then
			local name = SpokenPlaces:GetMapName(cityID)
			if name then cityByName[name] = cityID end
		end
	end
	-- Found by what is explored under its overlays, not by having overlays: some maps carry one
	-- the game always draws (Moonglade's whole map), explored or not.
	for _, overlay in ipairs(overlays) do
		local r = overlay.hitRect
		if r then
			local scaleX, scaleY = 1 / layer.layerWidth, 1 / layer.layerHeight
			if r.right <= 1 and r.bottom <= 1 then scaleX, scaleY = 1, 1 end
			for i = 1, SAMPLES do
				for j = 1, SAMPLES do
					local x = (r.left + (r.right - r.left) * (i - 0.5) / SAMPLES) * scaleX
					local y = (r.top + (r.bottom - r.top) * (j - 0.5) / SAMPLES) * scaleY
					local okAt, ids = pcall(info.GetExploredAreaIDsAtPosition, mapID, CreateVector2D(x, y))
					for _, areaID in ipairs(okAt and ids or {}) do
						local name = C_Map.GetAreaInfo(areaID)
						if name then
							exploredNames[name] = exploredNames[name] or mapID
							result.zone = true
							result.why.zone = result.why.zone or ("explored on its map: " .. name)
							local key = SpokenPlaces:ResolveAreaKey(name, mapID)
							if key then result.keys[key] = true end
							local cityID = cityByName[name]
							if cityID then result.cities[cityID] = true end
						end
					end
				end
			end
		end
	end
	ShareExploration(mapID, result)
	return result
end

local function Explored(mapID)
	return explored[mapID] or Scan(mapID)
end

-- Every zone's map read, for /spp found's list of every place. Once until RefreshFound.
local everyZone = false
local function ScanEveryZone()
	if everyZone then return end
	everyZone = true
	for mapID in pairs(SpokenPlaces.Zones or {}) do
		Explored(mapID)
	end
end

--- Forget what the maps said, so they are read again when next asked: exploring anywhere since
--- (a GM's .cheat explore too) shows. Called when the world map or Azeroth's Compendium opens and when
--- the game reports something explored.
function SpokenPlaces:RefreshFound()
	explored, exploredNames, everyZone = {}, {}, false
end

--- Whether the character has found the zone `mapID` (areaKey nil) or its area `areaKey`, and
--- as a second value why: what /spp found prints.
function SpokenPlaces:IsFound(mapID, areaKey)
	if not mapID then
		return false
	end
	local visited = Visited()
	if areaKey then
		if visited[VisitKey(mapID, areaKey)] then return true, "stood in" end
		if Explored(mapID).keys[areaKey] then return true, "explored on the map" end
		-- An area the client puts in another zone than its story's (Razorfen Downs' entrance in The
		-- Barrens, Strahnbrad in Alterac Mountains) is stood in and explored on that zone's map. A
		-- visit recorded under the story's own map, above, still counts.
		for _, at in ipairs(self:FoundOn(mapID, areaKey)) do
			if visited[VisitKey(at, areaKey)] then return true, "stood in" end
			if Explored(at).keys[areaKey] then return true, "explored on map " .. tostring(at) end
		end
		return false
	end
	if visited[VisitKey(mapID)] then return true, "stood in" end
	if Explored(mapID).zone then return true, Explored(mapID).why.zone end
	-- A city by its name on the zone around it, the one map that can show it explored. Read
	-- alone: every zone's map on each open costs some 50 zones' overlays, 16 calls each.
	local around = self.CityIn and self.CityIn[mapID]
	if around then Explored(around) end
	local name = self:GetMapName(mapID)
	if name and exploredNames[name] then
		return true, "its name explored on map " .. tostring(exploredNames[name])
	end
	for _, area in ipairs(self:AreasIn(mapID)) do
		if visited[VisitKey(mapID, area.key)] then return true, "stood in its area " .. area.key end
	end
	return false
end

--- An area a click on the map just resolved: only an explored one resolves, so it is found, even
--- where the samples IsFound reads miss its shape (a road, a riverbank).
function SpokenPlaces:MarkFound(mapID, areaKey)
	if mapID and areaKey then self:RememberHistory("visited", VisitKey(mapID, areaKey), true) end
end

--- Every place counted found, and why, for /spp found.
function SpokenPlaces:PrintFound()
	ScanEveryZone()
	local lines = 0
	for mapID in pairs(self.Zones or {}) do
		local name = self:GetMapName(mapID) or tostring(mapID)
		local found, why = self:IsFound(mapID)
		if found then
			self:Print("%s [%d]: %s", name, mapID, why or "?")
			lines = lines + 1
		end
		for _, area in ipairs(self:AreasIn(mapID)) do
			local areaFound, areaWhy = self:IsFound(area.mapID, area.key)
			if areaFound then
				self:Print("  %s > %s: %s", name, area.key, areaWhy or "?")
				lines = lines + 1
			end
		end
	end
	self:Print("%d found", lines)
end

--- Whether Azeroth's Compendium lists every place or only those found.
function SpokenPlaces:ShowsUndiscovered()
	return self:Get("showUndiscovered") == true
end

local function InstanceZone()
	local map = GetInstanceInfo and NotSecret((select(8, GetInstanceInfo())))
	local dungeon = map and _G.SpokenDungeons and SpokenDungeons.dungeons[map]
	return dungeon and dungeon.zone
end

-- Where the character stands, recorded on every zone change.
local function RecordVisit()
	if SpokenPlaces:IsPlayerDead() then
		return
	end
	local _, mapID = SpokenPlaces:GetLoreWithFallback(SpokenPlaces:GetPlayerMapID())
	local subZone = SpokenPlaces:CurrentSubZone()
	local function RecordArea(zone)
		if not zone or not subZone or subZone == "" then return end
		local _, key = SpokenPlaces:GetSubzoneLore(zone, subZone)
		if key then SpokenPlaces:RememberHistory("visited", VisitKey(zone, key), true) end
	end
	if not mapID then
		-- A dungeon has no uiMap, and its areas (King's Alley) are listed in its entrance's zone.
		RecordArea(InstanceZone())
		return
	end
	-- Between zones (at sea, on a zeppelin) the map is the continent's or the world's: no place.
	local info = C_Map and C_Map.GetMapInfo and C_Map.GetMapInfo(mapID)
	if info and info.mapType and info.mapType < 3 then
		return
	end
	SpokenPlaces:RememberHistory("visited", VisitKey(mapID), true)
	RecordArea(mapID)
end

function SpokenPlaces:SetupDiscovery()
	local function Refresh() SpokenPlaces:RefreshFound() end
	-- The game says when exploration changes, where it has the event; a zone change covers the rest.
	self:OnZoneChanged(function() RecordVisit(); Refresh() end)
	if WorldMapFrame and WorldMapFrame.HookScript then WorldMapFrame:HookScript("OnShow", Refresh) end
	local events = CreateFrame and CreateFrame("Frame")
	if events then
		pcall(events.RegisterEvent, events, "MAP_EXPLORATION_UPDATED")
		events:SetScript("OnEvent", Refresh)
	end
end
