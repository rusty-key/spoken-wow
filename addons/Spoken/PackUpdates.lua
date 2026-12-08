setfenv(1, SpokenEnv)

local chat = C_ChatInfo
if not chat or not chat.RegisterAddonMessagePrefix or not chat.SendAddonMessage then return end

local PREFIX = "SpokenPacks1"
-- Leave room for the prefix on clients that count it against the message limit.
local MAX_MESSAGE_BYTES = 240
local SEND_INTERVAL = 10
-- Every newer client hears the same request; a random wait lets one answer first and the rest
-- drop their copy, instead of the whole guild replying at once.
local REPLY_SPREAD = 4
local channels = {
    GUILD = { replies = {} },
    PARTY = { replies = {} },
    RAID = { replies = {} },
}
local packs = {}
local requestPackets

local function ParseVersion(text)
    if type(text) ~= "string" or #text > 29 then return end
    local major, minor, patch = text:match("^(%d+)%.(%d+)%.(%d+)$")
    if major and #major <= 9 and #minor <= 9 and #patch <= 9 then
        return { tonumber(major), tonumber(minor), tonumber(patch), text = text }
    end
end

local function IsNewer(a, b)
    for i = 1, 3 do
        if a[i] ~= b[i] then return a[i] > b[i] end
    end
    return false
end

local function ScanPacks()
    for _, language in ipairs(Languages:Installed()) do
        for _, folder in ipairs(language.folders) do
            if not packs[folder] and #folder <= 120 and folder:match("^[%w_%-]+$") then
                local installed = ParseVersion(GetAddOnMetadata(folder, "Version"))
                if installed then packs[folder] = { installed = installed, title = Addon:Title(folder) } end
            end
        end
    end
end

local function MakePackets(kind, entries)
    local fields = {}
    for folder, pack in pairs(entries) do
        fields[#fields + 1] = " " .. folder .. "=" .. pack.installed.text
    end
    table.sort(fields)
    local packets, message = {}, kind
    for _, field in ipairs(fields) do
        if #message + #field > MAX_MESSAGE_BYTES then
            packets[#packets + 1] = message
            message = kind
        end
        message = message .. field
    end
    if message ~= kind then packets[#packets + 1] = message end
    return packets
end

local function GroupChannel()
    if not NotSecret(IsInGroup(LE_PARTY_CATEGORY_HOME)) then return end
    if NotSecret(IsInRaid(LE_PARTY_CATEGORY_HOME)) then return "RAID" end
    return "PARTY"
end

local function CanSend(channel)
    if channel == "GUILD" then return NotSecret(IsInGuild()) end
    return channel == GroupChannel()
end

local function Send(channel, packet)
    if CanSend(channel) then chat.SendAddonMessage(PREFIX, packet, channel) end
end

local function QueueSend(channel, spread)
    local state = channels[channel]
    if state.waiting then return end
    state.waiting = true
    local wait = 1 + (spread and math.random() * spread or 0)
    C_Timer.After(math.max(wait, (state.nextSend or 0) - GetTime()), function()
        state.waiting = false
        -- A request already carries every version we'd send in a reply.
        local packets = state.request and requestPackets or MakePackets("V", state.replies)
        state.request, state.replies = nil, {}
        if not CanSend(channel) or #packets == 0 then return end
        state.nextSend = GetTime() + math.max(SEND_INTERVAL, #packets)
        Send(channel, packets[1])
        for i = 2, #packets do
            C_Timer.After(i - 1, function() Send(channel, packets[i]) end)
        end
    end)
end

-- Once per guild or group joined: a peer who arrives later sends its own request, and its versions
-- reach us with it. Asking again on every loading screen or roster change floods a raid.
local function Request(channel)
    local state = channel and channels[channel]
    if state and not state.asked and CanSend(channel) then
        state.asked, state.request = true, true
        QueueSend(channel)
    end
end

local function Rejoin()
    for channel, state in pairs(channels) do
        if not CanSend(channel) then state.asked = nil end
    end
    Request("GUILD")
    Request(GroupChannel())
end

-- A notice waits until newer versions stop arriving for this long, so it names the newest one any
-- peer sent rather than the first: replies wait up to 1 + REPLY_SPREAD and come a packet a second.
local NOTICE_QUIET = 1 + REPLY_SPREAD
local noticeDue
local function Observe(pack, version)
    if not IsNewer(version, pack.observed or pack.installed) then return end
    pack.observed = version
    if pack.notified then return end
    local due = GetTime() + NOTICE_QUIET
    noticeDue = due
    C_Timer.After(NOTICE_QUIET, function()
        if noticeDue ~= due then return end
        noticeDue = nil
        for _, known in pairs(packs) do
            if known.observed and not known.notified then
                known.notified = true
                if not Addon.db.profile.Contribute.HidePackUpdates then
                    DEFAULT_CHAT_FRAME:AddMessage(Chat:Line(
                        format(L.VOICE_PACK_UPDATE_FMT, known.title, known.installed.text, known.observed.text)))
                end
            end
        end
    end)
end

local function Receive(prefix, message, channel)
    if NotSecret(prefix) ~= PREFIX then return end
    message, channel = NotSecret(message), NotSecret(channel)
    local state = channel and channels[channel]
    if not state or not CanSend(channel) or not message or #message > MAX_MESSAGE_BYTES then return end
    local kind, fields = message:match("^([QV]) (.+)$")
    if not kind then return end
    for field in fields:gmatch("%S+") do
        local folder, version = field:match("^([%w_%-]+)=([%d.]+)$")
        local pack = folder and packs[folder]
        local remote = pack and ParseVersion(version)
        if remote then
            Observe(pack, remote)
            if not IsNewer(pack.installed, remote) then
                -- Someone here already said this version or a newer one, so our reply adds nothing.
                state.replies[folder] = nil
            elseif kind == "Q" then
                state.replies[folder] = pack
                QueueSend(channel, REPLY_SPREAD)
            end
        end
    end
end

local events = CreateFrame("Frame")
events:RegisterEvent("PLAYER_ENTERING_WORLD")
events:SetScript("OnEvent", function(self, event, ...)
    if not requestPackets then
        ScanPacks()
        local result = next(packs) and chat.RegisterAddonMessagePrefix(PREFIX)
        if not result or (type(result) == "number" and result > 1) then
            self:UnregisterAllEvents()
            return
        end
        requestPackets = MakePackets("Q", packs)
        self:RegisterEvent("CHAT_MSG_ADDON")
        self:RegisterEvent("GROUP_ROSTER_UPDATE")
        self:RegisterEvent("PLAYER_GUILD_UPDATE")
    end
    if event == "CHAT_MSG_ADDON" then
        Receive(...)
    else
        Rejoin()
    end
end)
