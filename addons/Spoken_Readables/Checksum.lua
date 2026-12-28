-- The Lua half of pipelines/readables/tools/lib/naming.mjs.
--
-- THE TWO MUST AGREE EXACTLY. The exporter keys Data/Books.lua on this number, so a page
-- whose checksum differs by one is a page this addon can never find -- and it fails
-- silently, as a book that simply does not narrate.
--
-- Multiply, add, modulo, and nothing else: the clients this ships to run Lua 5.1, which has
-- no bitwise operators, and string.byte walks UTF-8 bytes, which is why the exporter hashes
-- bytes rather than characters. The modulus is the largest signed 32-bit prime, so every
-- intermediate value stays exact in the doubles Lua stores numbers as.

local ADDON_NAME, SpokenReadables = ...

local MODULUS = 2147483647
local FACTOR = 31

local byte, len, lower = string.byte, string.len, string.lower
-- The client provides these as globals and the test stub mirrors it; `or string.*` is what
-- keeps this file loadable in a plain Lua that does neither.
local gsub = gsub or string.gsub
local strfind = strfind or string.find

local function Sum(text)
	local sum = len(text) % MODULUS
	for i = 1, len(text) do
		sum = (sum * FACTOR + byte(text, i)) % MODULUS
	end
	return sum
end

---@param text string the page as the client is showing it
---@return number
function SpokenReadables:ChecksumOf(text)
	if type(text) ~= "string" then
		return 0
	end

	-- The exporter normalises before hashing: CRLF and WoW's $B become newlines, trailing
	-- spaces go, runs of blank lines collapse, the ends are trimmed and a signed page's HTML
	-- is laid out as lines. The client hands us text that has been through none of the last.
	return Sum(self:Normalise(text))
end

--- A signed page's checksum over its HTML, as packs built before the corpus stored the
--- page without it are keyed. Nil for any other page, whose two checksums are the same.
---@param text string the page as the client is showing it
---@return number|nil
function SpokenReadables:MarkedChecksumOf(text)
	if type(text) ~= "string" then
		return nil
	end
	local marked = self:Normalise(text, true)
	local plain = self:Normalise(text)
	return marked ~= plain and Sum(marked) or nil
end

-- The tags of a signed page, as MARKUP in tools/lib/text.mjs lists them. Anything else in
-- brackets is the book's own words.
local MARKUP = {
	html = true, body = true, p = true, br = true, img = true, a = true, span = true, b = true,
	h1 = true, h2 = true, h3 = true, h4 = true, h5 = true, h6 = true,
}

local ENTITIES = { amp = "&", quot = "\"", apos = "'", nbsp = " " }

--- The name alone is not enough: "<A solitary bandit sits...>" opens with one. A tag's name is
--- followed by its end or by an attribute.
local function IsMarkup(name, rest)
	return MARKUP[lower(name)] == true
		and (strfind(rest, "^%s*/?$") or strfind(rest, "^%s+[%a_-]+%s*=")) ~= nil
end

--- unmark in tools/lib/text.mjs. Whitespace is ASCII on both sides: JavaScript's \s would
--- also take an ideographic space that Lua's %s does not.
local function Unmark(text)
	text = gsub(text, "[ \t\n\r\f\v]+", " ")
	text = gsub(text, "<(/?)([%w_]+)([^>]*)>", function(slash, name, rest)
		if not IsMarkup(name, rest) then return nil end
		name = lower(name)
		if (slash == "" and name == "br") or (slash == "/" and (name == "p" or strfind(name, "^h%d$"))) then
			return "\n"
		end
		return ""
	end)
	text = gsub(text, "&(%a+);", function(name) return ENTITIES[name] end)
	text = gsub(text, " +", " ")
	text = gsub(text, " \n", "\n")
	text = gsub(text, "\n ", "\n")
	text = gsub(text, "^ ", "")
	text = gsub(text, " $", "")
	while strfind(text, "\n\n\n") do
		text = gsub(text, "\n\n\n", "\n\n")
	end
	text = gsub(text, "^\n+", "")
	text = gsub(text, "\n+$", "")
	return text
end

local function IsSigned(text)
	for _, name, rest in string.gmatch(text, "<(/?)([%w_]+)([^>]*)>") do
		if IsMarkup(name, rest) then return true end
	end
	return false
end

--- The storage form the exporter hashes. Mirrors normaliseText in tools/lib/text.mjs.
--- `keepMarkup` stops before the HTML is laid out, for MarkedChecksumOf.
function SpokenReadables:Normalise(text, keepMarkup)
	text = gsub(text, "\r\n", "\n")
	text = gsub(text, "\r", "\n")
	text = gsub(text, "%$[Bb]", "\n")
	-- Trailing whitespace per line, then runs of blank lines, then the ends. Done in that
	-- order because trimming first would leave a "   \n" in the middle looking blank.
	text = gsub(text, "[ \t]+\n", "\n")
	text = gsub(text, "[ \t]+$", "")
	while strfind(text, "\n\n\n") do
		text = gsub(text, "\n\n\n", "\n\n")
	end
	text = gsub(text, "^%s+", "")
	text = gsub(text, "%s+$", "")
	if not keepMarkup and IsSigned(text) then
		text = Unmark(text)
	end
	return text
end

--- Whether the Spoken folder beside this addon has what contributing calls. An older one does not,
--- and a player on it has no contribute button rather than an error.
function SpokenReadables:CoreIsCurrent()
	local contribute = _G.Spoken and Spoken.Contribute
	return contribute and contribute.NameWords and contribute.ReplaceWord and contribute.ReaderFields
		and contribute.Detemplate and true or false
end

--- Every checksum a page on screen may be keyed under: as shown and marked, and, where the client
--- wrote the reader's name, class or race in, with the tokens put back as the packs key it.
function SpokenReadables:ChecksumsOf(text)
	local checksums = { self:ChecksumOf(text), self:MarkedChecksumOf(text) }
	local tokened = self:TokenedText(text)
	if tokened and tokened ~= text then
		checksums[#checksums + 1] = self:ChecksumOf(tokened)
		checksums[#checksums + 1] = self:MarkedChecksumOf(tokened)
	end
	return checksums
end

--- The page with this reader's name, class and race put back as tokens, as the site keys it, so
--- every character's copy of a page is one page. Nil where the Spoken folder is too old to do it.
function SpokenReadables:TokenedText(text)
	if not self:CoreIsCurrent() then
		return nil
	end
	-- An older Spoken folder has no StrictClass and keeps the loose boundary.
	local strict = Spoken.Contribute.StrictClass and Spoken.Contribute:StrictClass() or nil
	return Spoken.Contribute:Detemplate(text, strict)
end
