-- `/spoken log load`: what each /reload takes, and the memory Spoken's addons hold after it, kept
-- under a label so two builds can be compared. Off until a label is given.

local _, Developer = ...

local LoadTime = {}
Developer.LoadTime = LoadTime

local ADDONS = { "Spoken", "Spoken_Quests", "Spoken_Readables" }
-- Seconds. The modules finish loading their packs about a second after the world is entered.
local SETTLE = 5
-- Seconds the two clocks may differ: time() counts whole ones.
local AGREE = 1.5

local USAGE = "/spoken log load <label> | load | load off | load clear"

local function Saved()
	local db = Developer:DB()
	if type(db.load) ~= "table" then db.load = {} end
	if type(db.load.runs) ~= "table" then db.load.runs = {} end
	return db.load
end

local function Precise()
	return GetTimePreciseSec and GetTimePreciseSec() or nil
end

local function Memory()
	UpdateAddOnMemoryUsage()
	local total = 0
	for _, name in ipairs(ADDONS) do total = total + (GetAddOnMemoryUsage(name) or 0) end
	return total
end

local function Megabytes(kilobytes)
	return format("%.1f MB", (kilobytes or 0) / 1024)
end

--- Seconds since the logout. The precise clock may restart with the interface, so it counts only
--- where the computer's clock agrees with it.
local function Elapsed(left)
	local seconds, now = time() - left.wall, Precise()
	local precise = now and left.precise and now - left.precise
	if precise and math.abs(precise - seconds) <= AGREE then return precise end
	return seconds
end

local function Median(values)
	local sorted = {}
	for i, value in ipairs(values) do sorted[i] = value end
	table.sort(sorted)
	local middle = math.floor(#sorted / 2)
	if #sorted % 2 == 1 then return sorted[middle + 1] end
	return (sorted[middle] + sorted[middle + 1]) / 2
end

local function Group(run)
	return format("%s, %s, %s", run.label, run.client, run.text)
end

function LoadTime:Leave()
	local saved = Saved()
	saved.left = saved.label and { wall = time(), precise = Precise() } or nil
end

function LoadTime:Entered(isReload)
	local saved = Saved()
	local left = saved.left
	saved.left = nil
	if not (isReload and left and saved.label) then return end
	-- The loading screen ends with the first frame, which a zero timer waits for.
	C_Timer.After(0, function()
		local run = {
			label = saved.label,
			client = (GetBuildInfo()),
			text = Developer:Spoken():TextLanguage(),
			seconds = Elapsed(left),
			loaded = Memory(),
		}
		C_Timer.After(SETTLE, function()
			collectgarbage("collect")
			run.kept = Memory()
			table.insert(saved.runs, run)
			Developer:Print("%s: reload %.2f s, Spoken's addons %s, %s once cleaned up", Group(run), run.seconds,
				Megabytes(run.loaded), Megabytes(run.kept))
		end)
	end)
end

function LoadTime:Summary()
	local saved = Saved()
	if #saved.runs == 0 then
		Developer:Print("no reloads recorded: " .. USAGE)
		return
	end
	local order, groups = {}, {}
	for _, run in ipairs(saved.runs) do
		local name = Group(run)
		if not groups[name] then
			groups[name] = { seconds = {}, loaded = {}, kept = {}, shown = {} }
			table.insert(order, name)
		end
		local group = groups[name]
		table.insert(group.seconds, run.seconds)
		table.insert(group.shown, format("%.2f", run.seconds))
		table.insert(group.loaded, run.loaded)
		table.insert(group.kept, run.kept)
	end
	for _, name in ipairs(order) do
		local group = groups[name]
		Developer:Print("%s: %d %s, median %.2f s (%s), memory %s, %s once cleaned up", name, #group.seconds,
			#group.seconds == 1 and "run" or "runs", Median(group.seconds), table.concat(group.shown, ", "),
			Megabytes(Median(group.loaded)), Megabytes(Median(group.kept)))
	end
end

function LoadTime:Command(rest)
	local saved = Saved()
	if rest == "" then
		self:Summary()
	elseif rest == "off" then
		saved.label = nil
		Developer:Print("reloads are no longer recorded")
	elseif rest == "clear" then
		saved.runs = {}
		Developer:Print("the recorded reloads are cleared")
	else
		saved.label = rest
		Developer:Print("each /reload is now recorded as \"%s\"; /spoken log load sums them up", rest)
	end
end
