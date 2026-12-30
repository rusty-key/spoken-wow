-- SpokenPlaces -- the language axis.
--
-- Two identifiers live here and are deliberately never merged:
--
--   client locale   GetLocale(). Decides what GetSubZoneText and
--                   MapUtil.FindBestAreaNameAtMouse hand back, and therefore
--                   which alias table turns those names into corpus keys. Also
--                   decides which glyphs the client's fonts can draw.
--
--   content language  What the player chose to read and hear. Decides which
--                   lore table is primary and which sound pack plays. Deliberately
--                   NOT which UI strings are used: those follow Spoken's Interface
--                   Language, the client's on Auto, so a translation shows the moment
--                   it exists instead of waiting for the whole lore corpus to be finished.
--
-- A German client reading English lore still needs German aliases. Getting that
-- backwards is the failure that presents as "the addon just does not work in
-- German", so every function below says which of the two it takes.
--
-- This file loads before Core.lua and before anything under Data/, because the
-- generated data files ask ShouldLoadLanguage whether to build their tables at
-- all. That question can only be answered this early because Spoken_Places.toc sets
-- LoadSavedVariablesFirst -- SpokenPlacesSettings is already populated when these files
-- run. Removing that .toc line does not error; it silently pins every player to
-- English.

local ADDON_NAME, SpokenPlaces = ...

-- The saved variables were SpokenZonesSettings and SpokenZonesCharacter before the module was
-- Places. The .toc lists the old names after the new, so they are loaded once more and carried
-- over here; left nil, they are not saved again.
if SpokenPlacesSettings == nil then SpokenPlacesSettings = SpokenZonesSettings end
if SpokenPlacesCharacter == nil then SpokenPlacesCharacter = SpokenZonesCharacter end
SpokenZonesSettings, SpokenZonesCharacter = nil, nil

-- The settings live in Spoken's profile (Spoken:BindModuleSettings), copied from
-- SpokenZonesSettings the first time. `dump` is a developer's scratch table, not a setting.
-- Bound here, before anything reads the language, and again in Core.lua's InitConfig.
function SpokenPlaces:BindSettings()
	if not (Spoken and Spoken.BindModuleSettings) then return end
	Spoken:BindModuleSettings("Places", SpokenPlacesSettings, function(settings)
		SpokenPlacesSettings = settings
		SpokenPlaces:MoveLanguageToSpoken()
		if SpokenPlaces.OnSettingsBound then SpokenPlaces:OnSettingsBound() end
	end, { dump = true })
end

-- The stories' language was this page's Text Language; it is Spoken's now, for every module. A
-- profile's choice here moves there the first time the profile is bound, unless Spoken's already
-- has one, and is dropped here so it never moves twice. Nil here was Auto, as it is there.
function SpokenPlaces:MoveLanguageToSpoken()
	local pref = SpokenPlacesSettings and SpokenPlacesSettings.language
	if pref == nil or not (Spoken and Spoken.SetTextLanguage) then return end
	if type(pref) == "string" and Spoken:TextLanguageChoice() == nil then Spoken:SetTextLanguage(pref) end
	SpokenPlacesSettings.language = nil
end
SpokenPlaces:BindSettings()

-- The languages a game client runs in, which Spoken's registry keeps for every module, in the
-- order the lists show them. They are the only ones this addon lists by itself: any other is one
-- an installed pack declares, and it is offered for reading only where that pack's .toc says it
-- carries lore (X-SpokenPlaces-Lore). Without Spoken (a hand install) the list is just English.
-- A language here is not a language with content: readiness is a separate question, answered by
-- Data/Languages.lua.
--
-- `script` is what the client's fonts must be able to draw; a pack's language has none, and is
-- tested by drawing its name. `name` is ASCII so it survives being printed on a client whose fonts
-- cannot draw `native`. `native` is the endonym shown wherever a language is listed -- Latin-script
-- endonyms draw on every client, and anything else is only ever listed where CanRenderLanguage
-- already passed, so no list can show boxes.
--
-- tools/validate.mjs holds Spoken's built-in list to the languages in tools/lib/locales.mjs that a
-- client runs in, which are the ones the pipelines build aliases and data folders for.
SpokenPlaces.LOCALES = Spoken and Spoken.BuiltinLanguages and Spoken:BuiltinLanguages()
	or { { code = "enUS", name = "English", native = "English", script = "latin" } }

local BASE = "enUS"

local builtin = {}
for _, locale in ipairs(SpokenPlaces.LOCALES) do
	builtin[locale.code] = locale
end

--- The registry's entry for a language, or nil where it is neither built in nor declared by an
--- installed pack. Without Spoken only the list above is known.
local function Entry(code)
	if not code then return nil end
	if Spoken and Spoken.Language then return Spoken:Language(code) end
	return builtin[code]
end

-- The places a text pack (Spoken's Texts.lua) brings in this language, or nil. Only the Text
-- Language's packs are loaded, so another language has none.
local function TextPackLore(code)
	return Spoken and Spoken.TextSection and Spoken:TextSection(code, "places") or nil
end

-- The places a content pack brings in this language, by kind, or nil.
local function ContentLore(code, kind)
	local byCode = Spoken and Spoken.ContentIn and Spoken:ContentIn("places", kind)
	return byCode and byCode[code] or nil
end

-- `entries` laid over `data`, map by map; a subzone map's areas one by one, so a pack can add
-- areas to a zone Spoken already tells. With `keep`, only what `data` has not got: a text pack's
-- translation is never overwritten by the content it translates.
local function LayOver(data, kind, entries, keep)
	for mapID, entry in pairs(entries) do
		if kind == "subzones" and type(data[mapID]) == "table" then
			for key, area in pairs(entry) do
				if not (keep and data[mapID][key] ~= nil) then data[mapID][key] = area end
			end
		elseif not (keep and data[mapID] ~= nil) then
			data[mapID] = entry
		end
	end
end

-- Whether lore can exist in this language at all: built in, or brought by a pack that says it
-- carries some, or by a text pack. Lore is offered whole, with no line falling back to another
-- language, so a language whose packs carry only voices would be a menu entry that opens on empty
-- pages.
local function HasLore(code)
	if builtin[code] then return true end
	local entry = Entry(code)
	return (entry ~= nil and entry.lore == true) or TextPackLore(code) ~= nil
end

function SpokenPlaces:HasLore(code)
	return HasLore(code)
end

SpokenPlaces.clientLocale = GetLocale()

-- Whether a game client runs in this language: a built-in one.
function SpokenPlaces:IsClientLanguage(code)
	return code ~= nil and builtin[code] ~= nil
end

-- Localized area name -> English corpus key, keyed by *client* locale.
-- Populated by Data/<locale>/Aliases.lua.
SpokenPlaces.Aliases = {}
-- Localized area name -> uiMapID -> English corpus key, for a name the client gives more than
-- one place. Only in the alias files built since the table existed.
SpokenPlaces.ZoneAliases = {}

--------------------------------------------------------------------------------
-- Readiness
--------------------------------------------------------------------------------

-- Coverage per language, generated by tools/locale/build-languages.mjs into
-- Data/Languages.lua. Declared here so this file works before that one loads and
-- on a build where it is missing: without it only English exists, which is the
-- state the addon shipped in for its whole life so far.
SpokenPlaces.Languages = SpokenPlaces.Languages or {}

local function coverage(code)
	local list = SpokenPlaces.Languages
	for i = 1, #list do
		if list[i].code == code then
			return list[i]
		end
	end
	return nil
end

-- A built-in language is ready when any lore line has a translation (and, for a
-- non-English one, an alias table); a place it lacks is not told. Interface
-- strings are not required -- they fall back to English per key. Computed at
-- build time: only the active language's lore is loaded here to look at.
-- A pack that carries lore is taken at its word: the addon cannot count its lines either.
function SpokenPlaces:IsLanguageReady(code)
	if code == BASE then
		return true
	end
	-- Data/Languages.lua counts Classic's lines. Where those are dropped a language has only what the
	-- packs bring, and without any it would read as empty pages in place of English.
	local builtinLore = not (Spoken and Spoken.HasBuiltinContent) or Spoken:HasBuiltinContent()
	if not builtinLore and (ContentLore(code, "zones") or ContentLore(code, "subzones")) then
		return true
	end
	local covered = builtinLore and coverage(code)
	if covered and covered.ready then
		return true
	end
	local entry = Entry(code)
	return ((entry and entry.lore) or TextPackLore(code)) and true or false
end

-- The pages set font files, which lack the font object's fallbacks, so the language must draw in
-- the file itself.


--- The font file to write `code` (the lore's language by default) in where a page uses
--- `fontObject`, or nil where none draws it: Spoken's answer, kept in this addon's own cache.
--- Without Spoken only the built-in Latin languages draw, in the object's own font.
function SpokenPlaces:FontFor(fontObject, code)
	code = code or self:GetLanguage()
	if Spoken and Spoken.FontForLanguage then return Spoken:FontForLanguage(fontObject, code, self) end
	local locale = builtin[code]
	return locale and locale.script == "latin" and fontObject and fontObject.GetFont and fontObject:GetFont() or nil
end

-- Whether this client's fonts can draw this language. Without any, Chinese lore on a German
-- client is a screen of boxes, a bug report that looks like corrupted data.
function SpokenPlaces:CanRenderLanguage(code)
	if Spoken and Spoken.CanRenderLanguage then return Spoken:CanRenderLanguage(code, self) end
	return code == BASE or (builtin[code] ~= nil and builtin[code].script == "latin")
end

--------------------------------------------------------------------------------
-- Selection
--------------------------------------------------------------------------------

-- The stored preference, or nil for "follow the client": Spoken's Text Language, which every
-- module reads, and this addon's own without Spoken. The two are not the same: a player who never
-- chose should start reading German the day German ships, while one who explicitly picked English
-- must keep English.
function SpokenPlaces:GetLanguagePreference()
	local pref
	if Spoken and Spoken.TextLanguageChoice then
		pref = Spoken:TextLanguageChoice()
	else
		pref = SpokenPlacesSettings and SpokenPlacesSettings.language
	end
	return type(pref) == "string" and HasLore(pref) and pref or nil
end

function SpokenPlaces:IsPreviewingLanguage()
	return (SpokenPlacesSettings and SpokenPlacesSettings.languagePreview) and true or false
end

-- Whether a language may be selected at all. Preview mode relaxes readiness so
-- an unfinished translation can be looked at, but never relaxes the font check:
-- previewing boxes tells you nothing.
function SpokenPlaces:IsLanguageSelectable(code)
	if not HasLore(code) then
		return false
	end
	if not self:CanRenderLanguage(code) then
		return false
	end
	return self:IsLanguageReady(code) or self:IsPreviewingLanguage()
end

-- What Auto reads: the client's own language once it is ready, English until
-- then. Options names it beside Auto, so a player can see what they will get
-- without having to pick it -- and picking it would pin them to it.
function SpokenPlaces:GetAutoLanguage()
	local client = self.clientLocale
	if self:IsClientLanguage(client) and self:IsLanguageReady(client) and self:CanRenderLanguage(client) then
		return client
	end
	return BASE
end

local function resolve()
	local pref = SpokenPlaces:GetLanguagePreference()
	if pref and SpokenPlaces:IsLanguageSelectable(pref) then
		return pref
	end
	return SpokenPlaces:GetAutoLanguage()
end

-- What the settings in force now would read: not what was loaded (GetLanguage), which a profile
-- chosen later can disagree with until the interface reloads.
function SpokenPlaces:ResolveLanguage()
	return resolve()
end

-- Resolved at load: the generated data files consult it as they load and only get
-- one chance to build their table. Everything that changes the answer therefore
-- asks for a /reload. The one exception is a character the client does not know
-- yet: every language it may read is loaded, and SettleLanguage picks one at login.
SpokenPlaces.language = resolve()
SpokenPlaces.openLanguages = Spoken and Spoken.OpenTextLanguages and Spoken:OpenTextLanguages() or nil

-- Runs as a profile is bound. While the languages are open, the first after load is at login, once
-- Spoken has settled the Text Language.
function SpokenPlaces:SettleLanguage()
	if not self.openLanguages then return end
	self.openLanguages = nil
	local lore, wanted = self.CaptionLore or {}, resolve()
	local own = lore[wanted]
	-- One no saved profile had at load has no stories here: it waits for a reload.
	if own then
		self.language, self.Zones, self.Subzones = wanted, own.zones or {}, own.subzones or {}
	end
	for code in pairs(lore) do
		if not self:ShouldLoadLanguage(code) then lore[code] = nil end
	end
end

function SpokenPlaces:GetLanguage()
	return self.language
end

-- Every language the player could pick right now: the built-in ones in LOCALES order, then those
-- whose installed packs carry lore, by code.
function SpokenPlaces:GetSelectableLanguages()
	local out = {}
	for i = 1, #self.LOCALES do
		local locale = self.LOCALES[i]
		if self:IsLanguageSelectable(locale.code) then
			table.insert(out, Entry(locale.code) or locale)
		end
	end
	for _, entry in ipairs(Spoken and Spoken.InstalledLanguages and Spoken:InstalledLanguages() or {}) do
		if not builtin[entry.code] and self:IsLanguageSelectable(entry.code) then
			table.insert(out, entry)
		end
	end
	return out
end

-- The registry's entry for a language: `code`, `name`, `native`, and for a pack's `font`.
function SpokenPlaces:GetLocaleInfo(code)
	return Entry(code)
end

-- Display name of a language: its own endonym where the game's font draws it, else its English
-- name or its code: text in the game's font, such as a label or a line of chat, must not get a
-- name that font cannot draw. The no-fonts warning uses the code, which is ASCII on every client.
function SpokenPlaces:GetLanguageName(code)
	local locale = Entry(code or BASE)
	if not locale then
		return tostring(code)
	end
	if builtin[locale.code] or (locale.native and Spoken:LanguageDraws(locale.code)) then
		return locale.native or locale.name or locale.code
	end
	return locale.name or locale.code
end

-- Stores the preference, or nil for Auto. Returns false when the language is not
-- selectable, so the caller can say why rather than storing a choice that resolves
-- to English. A language picked here is kept on every client, whatever language it
-- runs in; Auto is the one choice that follows the client.
--
-- Takes effect on /reload. Nothing here fakes a live switch: the tables for a
-- language that was not active at load were never built, and pretending
-- otherwise would show half-translated screens.
function SpokenPlaces:SetLanguage(code)
	if code ~= nil and not self:IsLanguageSelectable(code) then
		return false
	end
	if Spoken and Spoken.SetTextLanguage then return Spoken:SetTextLanguage(code) end
	SpokenPlacesSettings.language = code
	return true
end

function SpokenPlaces:SetLanguagePreview(enabled)
	SpokenPlacesSettings.languagePreview = enabled and true or false
end

--------------------------------------------------------------------------------
-- Interface strings
--
-- SpokenPlaces.L is every string the interface can show, looked up by name:
-- the active language first, English second, and the key itself last so a
-- missing string is legible on screen rather than a nil concatenation error.
--
-- SCAFFOLDING. Only a few files draw their text from here so far -- see
-- Locale/enUS.lua for which -- and the rest still hold English literals. The
-- pattern to follow when converting one is in UI/SoundQueueUI.lua, and the rule
-- that matters is positional format arguments (%1$s), because word order is
-- exactly what a translator cannot fix inside a Lua concatenation.
--------------------------------------------------------------------------------

SpokenPlaces.Strings = { enUS = {} }

-- Interface strings follow Spoken's Interface Language, never the content language: the built-in
-- language's whose locale file loaded, the client's on Auto, with an interface pack's laid over
-- them (Locale/Interface.lua). Without Spoken, the client's.
SpokenPlaces.interfaceBase = Spoken and Spoken.InterfaceBase and Spoken:InterfaceBase()
	or SpokenPlaces.clientLocale

local warnedMissing = {}

SpokenPlaces.L = setmetatable({}, {
	__index = function(_, key)
		local active = SpokenPlaces.Strings[SpokenPlaces.interfaceBase]
		local value = active and active[key]
		if value ~= nil then
			return value
		end

		value = SpokenPlaces.Strings.enUS[key]
		if value ~= nil then
			return value
		end

		-- Only in debug mode, and only once: a key with no English string is a
		-- bug in this addon rather than a gap in a translation, and it should be
		-- findable by playing rather than by grepping.
		if SpokenPlaces:Get("debug") and not warnedMissing[key] then
			warnedMissing[key] = true
			SpokenPlaces:Print("|cffffcc00no string for|r [[%s]]", key)
		end
		return "[[" .. key .. "]]"
	end,
})

-- Called by Locale/<code>.lua, which guards itself on the Interface Language
-- (Spoken:InterfaceIn), with a pack's laid over by Locale/Interface.lua: interface
-- strings are useful the moment one of them exists, unlike lore, which is only offered whole.
--
-- STRINGS DO FALL BACK TO ENGLISH, unlike the lore. A missing string is an unlabelled
-- button, and an English label is a strictly better answer than an empty one; a
-- missing line of lore has an honest empty state, which prose from another language
-- does not improve on. The readiness gate demands 100% of both before a language is
-- offered, so both paths are safety nets rather than plans.
function SpokenPlaces:RegisterStrings(code, strings)
	self.Strings[code] = strings
end

--------------------------------------------------------------------------------
-- Registration
--
-- The generated data files hand their tables here rather than assigning the
-- globals directly. That indirection is the escape hatch: if parsing every
-- language at login becomes measurable, each Data/<code>/ moves into its own
-- LoadOnDemand addon inside the same zip and calls exactly these functions.
--------------------------------------------------------------------------------

-- Whether a generated data file for `code` should build its table.
--
-- Keep English available for captions when a translated sound pack lacks a clip.
-- The lore browser still uses only the selected language. A language Spoken does not
-- build in is accepted like any other, since its tables come from its own pack.
function SpokenPlaces:ShouldLoadLanguage(code)
	if code == self.language or code == BASE then return true end
	if self.openLanguages and self.openLanguages[code] then return true end
	if not self:CanRenderLanguage(code) then return false end
	-- Packs can load after the lore tables. Spoken's registry read their metadata, which is
	-- there before their Lua, and keeps switching voices possible without retaining every
	-- language. Only a Places voice pack in the language plays captions in it: a quests pack
	-- does not, nor a pack whose places half is in another language.
	local entry = Entry(code)
	local metadata = (C_AddOns and C_AddOns.GetAddOnMetadata) or GetAddOnMetadata
	if entry and entry.folders and metadata then
		for _, folder in ipairs(entry.folders) do
			-- X-SpokenZones-Language: a pack released under the old name.
			local declared = metadata(folder, "X-SpokenPlaces-Language") or ""
			if declared == "" then declared = metadata(folder, "X-SpokenZones-Language") or "" end
			if declared == code then return true end
		end
	end
	return false
end

function SpokenPlaces:RegisterLoreData(code, kind, data)
	if not self:ShouldLoadLanguage(code) then
		return
	end
	-- Content and text packs are registered before the data files run, so the language's own file
	-- comes after them: their entries are laid over its, place by place, and win. A text pack's
	-- translation goes last, over a content pack's places too.
	local packed = TextPackLore(code)
	packed = packed and packed[kind]
	local content = ContentLore(code, kind)
	if content and content ~= data then
		-- Given the text pack's own table, as when a language has only a text pack's places.
		LayOver(data, kind, content, data == packed)
	end
	if packed and packed ~= data then LayOver(data, kind, packed) end
	self.CaptionLore = self.CaptionLore or {}
	self.CaptionLore[code] = self.CaptionLore[code] or {}
	self.CaptionLore[code][kind] = data
	if code == self.language then
		self[(kind == "zones") and "Zones" or "Subzones"] = data
	end
end

-- Aliases are keyed by client locale, not content language, so this guard is
-- deliberately not ShouldLoadLanguage.
function SpokenPlaces:ShouldLoadAliases(locale)
	return locale == self.clientLocale
end

function SpokenPlaces:RegisterAliases(locale, data, byZone)
	self.Aliases[locale] = data
	self.ZoneAliases[locale] = byZone
end

-- A text pack's places, taken as a lore pack's are. Its pack was loaded with Spoken, before this
-- addon, so they are here before the data files run.
for code in pairs(SpokenPlaces.openLanguages or { [SpokenPlaces.language] = true }) do
	for kind, data in pairs(TextPackLore(code) or {}) do
		SpokenPlaces:RegisterLoreData(code, kind, data)
	end
end
