-- Every `## Interface:` number the repo writes, and which client each one is. The numbers are
-- written by hand in the addons' .toc files, the packs' generated .toc (tts_cli/games.py, which
-- pipelines/lib/games.test.mjs holds to the Node packagers' copy) and the meta addons'
-- (package-meta.sh), so this is what keeps them one list. Run with `make test-player`.
local here = arg[0]:match("^(.*)/[^/]*$") or "."
package.path = here .. "/?.lua;" .. package.path
local stub = require("wow_client_stub")
local H = require("queue_helpers")
local Expect, Failures = H.Expecter(stub.print)
local ROOT = here .. "/../../"

local FOREVER = 16001
local CLIENTS = {
    [FOREVER] = "Forever 1.60.1",
    [11509] = "Classic Era 1.15.9",
    [20506] = "Anniversary 2.5.6",
    [30403] = "Wrath Classic 3.4.3",
    [120105] = "Retail 12.1.5",
    [120107] = "Retail 12.1.7",
}

local function Read(path)
    local file = io.open(path, "rb")
    if not file then return nil end
    local text = file:read("*a")
    file:close()
    return text
end

local function Numbers(line)
    local list = {}
    for number in line:gmatch("%d+") do list[#list + 1] = tonumber(number) end
    return list
end

local function Check(where, line)
    for _, number in ipairs(Numbers(line)) do
        Expect(where .. " names a known client (" .. number .. ")", CLIENTS[number] ~= nil, true)
    end
end

local FOLDERS = { "Spoken", "Spoken_Quests", "Spoken_Places", "Spoken_Readables", "Spoken_Developer",
    "SpokenContributions", "SpokenPlacesAudio", "SpokenReadablesAudio", "Spoken_Bosses", "SpokenBossesAudio" }
local SUFFIXES = { "", "_Vanilla", "_TBC" }
for _, folder in ipairs(FOLDERS) do
    for _, suffix in ipairs(SUFFIXES) do
        local name = folder .. suffix .. ".toc"
        local text = Read(ROOT .. "addons/" .. folder .. "/" .. name)
        if text then
            local line = text:match("^## Interface:([^\r\n]*)")
            Expect(name .. " starts with its Interface line", line ~= nil, true)
            if line then
                Check(name, line)
                -- The unsuffixed .toc is the one Forever reads.
                if suffix == "" then
                    local listed = false
                    for _, number in ipairs(Numbers(line)) do listed = listed or number == FOREVER end
                    Expect(name .. " lists Forever, which rejects a .toc that does not", listed, true)
                end
            end
        elseif suffix == "" then
            Expect(folder .. " has its .toc", false, true)
        end
    end
end

-- Classic's packs and the meta addons are filed against the same clients, with the same line.
local games = "pipelines/quests/tts_cli/games.py"
local interfaces = assert(Read(ROOT .. games), games):match("\nINTERFACES = (%b{})") or ""
local retail = interfaces:match('"retail": "([^"]*)"')
Expect(games .. " writes Retail's Interface line", retail ~= nil, true)
Check(games, retail or "")

local packLines = {}
for _, source in ipairs({
    { games, interfaces, '"classic": "([^"]*)"' },
    { "scripts/quests/package-meta.sh", nil, "## Interface: ([^\r\n]*)" },
    { "scripts/spoken/package-meta.sh", nil, "## Interface: ([^\r\n]*)" },
}) do
    local path = source[1]
    local text = source[2] or assert(Read(ROOT .. path), path)
    local line = text:match(source[3])
    Expect(path .. " writes an Interface line", line ~= nil, true)
    if line then
        Check(path, line)
        packLines[#packLines + 1] = line
    end
end
for i = 2, #packLines do
    Expect("the packs' and meta addons' Interface lines agree (" .. i .. ")", packLines[i], packLines[1])
end

os.exit(Failures() == 0 and 0 or 1)
