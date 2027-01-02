local _, Stories = ...

-- Which story line a chat message is. Pure functions: no frames and no game state.
local Match = {}
Stories.Match = Match

-- How many said lines a listener may have missed and still follow the story.
Match.MISSED = 2
-- How many words of the expected line may differ, as two players may have two releases' wordings of it,
-- and how long the line must be: two other words make another line of a short one.
Match.CHANGED, Match.LONG = 2, 8

--- The words as they are compared: letter case, punctuation and runs of spaces are not.
function Match.Normalize(text)
	local lower = string.lower(text)
	local words = lower:gsub("%p+", ""):gsub("%s+", " "):gsub("^ ", ""):gsub(" $", "")
	-- A line of punctuation alone would be every such message.
	return words ~= "" and words or lower
end

local function EachWording(line, fn)
	fn(Match.Normalize(line.text))
	for _, older in ipairs(line.was or {}) do fn(Match.Normalize(older)) end
end

local function Words(text)
	local words = {}
	for word in text:gmatch("%S+") do table.insert(words, word) end
	return words
end

--- Whether `a` becomes `b` by changing, adding or dropping no more than Match.CHANGED words. Both are
--- normalized.
function Match.Near(a, b)
	local from, to = Words(a), Words(b)
	if math.min(#from, #to) < Match.LONG or math.abs(#from - #to) > Match.CHANGED then return false end
	local row = {}
	for j = 0, #to do row[j] = j end
	for i = 1, #from do
		local corner = row[0]
		row[0] = i
		for j = 1, #to do
			local change = corner + (from[i] == to[j] and 0 or 1)
			corner = row[j]
			row[j] = math.min(change, row[j] + 1, row[j - 1] + 1)
		end
	end
	return row[#to] <= Match.CHANGED
end

--- [words] = { telling, line } for every spoken line of `tellings` (Stories:Tellings). False where two
--- lines share the words: "Run!" does not say which story it begins.
function Match.Index(tellings)
	local index = {}
	for _, telling in ipairs(tellings) do
		for _, line in ipairs(telling.said) do
			EachWording(line, function(words)
				local known = index[words]
				if known == nil then
					index[words] = { telling = telling, line = line }
				elseif known and known.line ~= line then
					index[words] = false
				end
			end)
		end
	end
	return index
end

--- The order of the last line a listener who heard the spoken line `order` still follows.
function Match.Reach(order)
	return order + 1 + Match.MISSED
end

--- The line of `telling` that `words` is, if it comes next after the spoken line `order` or a missed line
--- or two later. The exact words of a later line come before a near miss of an earlier one.
function Match.Next(telling, order, words)
	for _, same in ipairs({ function(wording) return wording == words end, function(wording) return Match.Near(wording, words) end }) do
		for at = order + 1, math.min(#telling.said, Match.Reach(order)) do
			local line, found = telling.said[at], false
			EachWording(line, function(wording) found = found or same(wording) end)
			if found then return line end
		end
	end
	return nil
end
