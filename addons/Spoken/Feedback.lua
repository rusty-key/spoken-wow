setfenv(1, SpokenEnv)

-- Invites English-voice players to rate upcoming voices or send their own, at every load until
-- the setting hides it.

Feedback = {
    -- Seconds after entering the world: the login burst of addon messages would bury it.
    DELAY = 10,
}
Spoken.Feedback = Feedback

local URL = Spoken.SITE_URL .. "/listen"
local OFFER_URL = URL .. "/offer"

local function SiteLink(id, url)
    return Chat:Link(id, (url:gsub("^https?://", "")))
end

function Feedback:Message()
    return Chat:Line(format(L.FEEDBACK_INVITE_FMT, SiteLink("feedback", URL), SiteLink("offer", OFFER_URL)))
end

function Feedback:Print()
    DEFAULT_CHAT_FRAME:AddMessage(self:Message())
end

function Feedback:HearsEnglish()
    return (Languages:SplitVoice(Spoken:VoiceOrder(Spoken:VoiceLanguage())[1])) == "enUS"
end

function Feedback:Announce()
    if Addon.db.profile.Contribute.HideFeedback or not self:HearsEnglish() then return end
    self:Print()
end

Chat:OnLink("feedback", function() Spoken:ShowContribution(URL, nil, true) end)
Chat:OnLink("offer", function() Spoken:ShowContribution(OFFER_URL, nil, true) end)
Chat:AfterLogin(Feedback.DELAY, function() Feedback:Announce() end)
