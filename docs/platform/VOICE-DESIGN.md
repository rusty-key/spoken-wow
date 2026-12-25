# Designing an original voice for Spoken

The goal is a voice that suits a WoW character type without copying anyone's real voice. Game
recordings are only inspiration. ElevenLabs never receives them, only a written description.

**Reference clips (recordings from the game) are for comparison and inspiration only.** Never clone one, remix one, or upload one to
ElevenLabs (Voice Clone, Voice Remix or design-from-audio). The page says so wherever a reference clip
appears; the only places they go are Gemini (the blind comparison and Revise), openSMILE, and the
picture Claude reads in What's different. Voice Remix is used only
on our own designed voices, by their ID; no recording goes with it.

All of it happens on `/voices/design` (Backstage, "Design new voices" on `/voices`). Anyone with
`configure` in a language may design and review its slots; anyone who may see `/voices` may listen.
Every version belongs to the team, so the whole team sees, reviews and builds on it.

## Before you start

- Add your **ElevenLabs** key on your profile. Designing, saving and sampling spend from it.
- Add a **Gemini** key on your profile (Google AI Studio, API keys) to use the blind comparison.
  It costs a few cents a run.
- Add an **Anthropic** key on your profile (Claude Console, API keys) for Claude's opinion in
  **What's different?**. It is optional; a few cents a run.
- The comparison listens to each slot's reference clip: its fish.audio reference window, else the first
  30 seconds of its first stored clip on `/voices`. A slot with neither is left out.

## 1. Compare the flavors blind

Slots are grouped by race, then gender. Open a group and press **Compare blind**.

- Every flavor of the race-gender goes to Gemini together, labeled A, B, C in a random order. It is
  never told the flavor names: told "shady", the model hears shady.
- It is told who uses each flavor (the busiest NPCs of each slot), because the voice has to suit
  those characters, not the flavor's name. For orc males, `guard` turned out to be grunts and
  soldiers, `standard` innkeepers and traders, and `shady` warlocks and rogues.
- When the site has openSMILE (below), each clip's measurements go with it, and the page shows them.
  Use the differences between flavors, not the absolute numbers: game audio is pitch-shifted and
  processed. Pitch tracking also fails on growled voices; when the numbers and your ears disagree,
  trust your ears.
- Gemini describes each voice relative to the others (age, pitch, timbre, texture, attitude, and
  the game's processing separately), ranks them, and drafts a prompt and a preview text for each.
  The page reveals which letter was which.
- Run it again if the two runs might disagree; keep what both agree on.

## 2. Write the prompt and the preview text

Press **Use this draft** under a flavor, **Design v1** on a slot without a version, or **New version
from vN** under **⋯** at the foot of a version. The form opens under the newest version. Template:

```
[Age] [gender] [race], [role: who uses this voice].
Unmistakably [masculine/feminine], [pitch], [timbre], [texture].
Speaks [pace], [energy], [attitude]. [What it is NOT, if needed.]
[Accent].
```

Nothing is added to the prompt: what you write is what Voice Design gets. Lessons from rounds one
and two:

- **Leave out wording about consonants (measured).** Round one's designed voices had s sounds far
  harsher than the live takes: the 95th percentile of the 5-10 kHz energy share was 0.40 in their
  sample lines against 0.09 in the live takes. Two things caused it: the old ending ("Perfect audio
  quality, dry close-mic studio recording, no reverb or effects") and wording about consonants or
  sibilants ("crisp", "sharp", "hissing", "sibilant", "snappy consonants"). A soft-recording ending
  ("Soft, gentle s sounds. Clean professional audiobook recording, close to a warm studio
  microphone, natural and full-bodied, no harshness, no room echo.") brought the median s-level over
  45 slots from 0.495 to 0.018 (live takes: 0.065), but it smoothed rough voices such as orcs and
  undead and made lines sound sterile, so do not use it. Where s sounds come out harsh, end with
  the short form instead ("Soft, gentle s sounds, recorded close to the microphone, no room echo."),
  or de-ess the voice. Voice settings do not fix harsh s sounds: speaker boost off and similarity 0.4 left
  them unchanged. These measurements were made with `eleven_ttv_v3`; the site now designs with
  `eleven_ttv_v4` and they have not been repeated on it. Don't go back to `eleven_multilingual_ttv_v2`:
  it had soft s sounds but far more room echo.
- **Words can shift the perceived gender.** "Higher than most", "slightly nasal", "wiry" and "tight"
  made a male orc sound female. Say "unmistakably masculine" (or feminine) and get attitude from the
  delivery, not from the pitch.
- **Mood words shift the race.** "Calm, wise, grounded, honor, warmth, deliberate" turned an orc into
  a tauren. Use words that fit the race and role, and say what to avoid ("not wise, not mystical").
- **The preview text shapes the voice as much as the prompt does.** A mentor line makes a mentor.
  Pick one of the slot's own lines under the form (100 characters at least).
- **Don't describe effects or post-processing.** Undead echo, elemental reverb or a pitch shift come
  out badly. Design a clean voice.
- **Keep the flavors of one race-gender consistent.** Share a base (age, accent, body) and add a few
  words per flavor, so they sound like one people.

Example (orc-male-guard, accepted on the first try):

```
A battle-hardened older male orc soldier, hulking and scarred. Low, dark, hollow voice with
heavy guttural gravel and an audible throat growl, rough and breathy at the edges. Speaks in
short, clipped, barked phrases with a slow, simmering menace between them; gruff, impatient
and intimidating, a guard who expects to be obeyed. General American accent. Soft, gentle s sounds,
recorded close to the microphone, no room echo.
```

## 3. Design, pick and save

- **Design 3 previews** calls Voice Design (`eleven_ttv_v4`) and keeps all three on the site. The
  three previews of one design differ enormously (s-levels of 0.74, 0.18 and 0.70 on one slot), so
  each is measured. The page shows its **s**-level (how harsh the s sounds are; live takes sit near
  0.07); its tooltip adds the **room** tail (the echo after a phrase, in dB), the speech **level** and,
  with openSMILE, pitch, roughness (HNR) and brightness (alpha ratio). Play them beside the slot's **Reference clip**.
- The page marks one **Recommended**, and gilds its **Save as voice** button: the softest s among the previews whose room tail is at most
  -17 dB and whose level is within 6 dB of the loudest; if none qualifies, the softest s. Your ears
  decide.
- The reference clip is there to compare against, by ear. It is never sent anywhere when you design.
- Press **Save as voice** beside the preview you want. It is created in *your* ElevenLabs account as
  `design-<slot>-v<n>`, and you become its holder: only you can voice lines with it or delete it.
  Teammates see whose account it is in. To use another preview instead, **Delete from ElevenLabs**,
  then save the other one; the old voice's sample lines go with it.
  Its verdicts stay: remove those that judged the old voice.

### Or use a voice you already have

**Use an ElevenLabs voice** in a slot's header lists the voices in your ElevenLabs account: ones
designed on the ElevenLabs dashboard, added from the library, or the slot's live voice. The one you
pick becomes the slot's next version, held by you, with no prompt and no previews; voice its lines
and review it like any other. Nothing is spent. The site never deletes a picked voice from your
account, nor a designed voice that a picked version of your team uses. You can remix a picked voice
like a designed one; whether that is right for a clone is your call. **Back to vN** removes a picked version until
players are shown it. Re-cloning a slot on `/voices` still replaces its live voice, even when a
picked version uses it.

## 4. Hear it on real lines

**Voice 3 lines** voices three lines of NPCs using the slot (a long quest text, a short bark, a
gossip line) the way regeneration would for you: your model and voice settings for the language,
and its accent tags. Play each **New** beside **Live**, what players hear now. Judge against that,
not only against the reference clip. **Voice the lines again** replaces them; **Voice other lines** under its arrow picks
three others. A version is first voiced on the lines of the slot's latest earlier version that has some, so the two are
heard side by side. Samples are kept with the version and never become takes. The two buttons
beside a line voice that line alone: again, or another line of its kind in its place. The other two
lines stay as they were, with their marks.

The settings button beside **Voice 3 lines** opens the voice's own model and voice settings,
as sliders: stability and similarity for v4 and v4 Turbo, which take nothing else, and style and
speaker boost too for older models. Only what the model takes is sent, here and everywhere lines are
voiced. Until someone sets them, sample lines use the
voicer's own settings for the language, as on `/voices`. Saved there, they hold for every version
of that voice (its race-gender-flavor slot) and for the whole team, and the cost beside the button
says so. **Use my settings** goes back to each voicer's own. A sample line keeps the model and
settings it was voiced with.

**What's different?** beside a line asks two judges at once, each on your own key, and shows their
answers side by side. Without a key, that judge is left out.

Both judge the version against the **live take**, which is the target: what the character should
sound like. The game reference only says what kind of character it is, and neither judge will call
the live take lacking or ask the version for something the live take does not have.

- **Gemini** hears the game reference, the live take and the version's take, and goes through what a
  director listens for, one by one: accent (which, how strong, whether it holds), pronunciation of
  names, cadence and phrasing, intonation, emphasis, emotional tone, persona, delivery style, then
  gender, age, timbre, body, pace and recording quality. For each it says how the three sound and how
  much the difference matters. A slot without a reference clip gets the two takes alone.
- **Claude** cannot hear. The site draws a picture of the game reference (its first 7 seconds), the
  live take and the version's take: a spectrogram with the pitch track for each, then their
  long-term spectra. Claude reads it beside their measurements (pitch, pace, formants, breathiness,
  roughness, brightness, s-level, room, level, the version's duration over the live take's, and for
  cadence and intonation: pauses, pitch movement, whether phrases end rising or falling, and the
  loudness swing of emphasis), the slot's users, the version's prompt and the reviewers' notes. It
  says what differs by how much, and which prompt words to change. Accent, emotion, persona and
  delivery need ears, so it leaves those to Gemini. In the first trial this was more precise than listening:
  scourge-male-standard v2 was 136 Hz against the reference's 89, 10-15 dB louder at 1-4 kHz and far
  less breathy, an articulate elf rather than an undead. Look at the picture under its answer.

Both judges also suggest prompt words to change. **Add to review**, under the answers once no judge
is still working, keeps every judge's finding with your next verdict as an *observation*: how the
version sounds next to the live take, labelled with who observed it. It is never your note. Each
judge's prompt changes come along ticked; untick the ones you disagree with. Each finding's
opposite goes into your note as a wish ("slower, breathier" observed puts "faster, less breathy" in
the note); edit it before you give the verdict. Adding again, after a judge you retried answers,
adds only what is new. Revise reads observations as the version's state,
never as an instruction. Verdicts given before observations existed hold What's different's notes
as plain notes; they were left as they were.

## 5. Review and iterate

- Give the version a verdict: **Good**, or **Needs work** plus one sentence on what is wrong ("sounds
  female", "too wise, like a tauren"). Write the note, then press **Good** or **Needs work**, which saves the
  verdict. Mark sample lines that sound right or wrong first; the marks go with it. Verdicts stack: a
  new one goes under the old, and the newest sets the version's status. Remove one given by mistake with its ✕.
- **Generate from review** at the foot of the newest version does the whole round in one press:
  Gemini rewrites the prompt from the review, then Voice Design makes the next version's three
  previews. It spends from both keys.
- Turn that sentence into prompt changes: remove the words that caused it, add an explicit anchor,
  and change the preview text if it pulled the voice the wrong way. Then **New version from vN** under **⋯**.
  Old versions stay, folded under the newest. Usually 1–3 rounds per voice.
- Or choose **Revise from review** under **⋯** (needs your Gemini key and the version's
  sample lines). Gemini hears the reference clip, the live take of the sample line marked wrong (else
  the first) and that line in the version, with their measurements when the site has the helper. It
  reads the slot's whole history: every version's prompt and every verdict's note, picked players'
  notes and observations, and which notes a later version marked good satisfied. It must satisfy
  every open note; when notes conflict, the newer wins; and it must not bring back a problem an
  earlier note fixed. It also reads the newest note on each of the race's other flavors, labelled
  with its slot. Only race-wide points carry over: write "trolls need a Jamaican accent" on one troll
  and every troll's revision reads it, but "too slow" on one stays with it. It also works on a version
  nobody has reviewed yet, from its siblings' notes. It fills in the next version's form with what it
  heard and a rewritten prompt. Edit the draft, then **Design 3 previews**.
- **Remix from review** keeps the voice and changes only what the review asks for: Gemini writes the
  changes ("Add a thick Scottish accent. Keep the timbre and pace."), then ElevenLabs Voice Remix (`eleven_ttv_v4`)
  makes the next version from this version's voice. Gemini also rewrites the whole prompt, which the
  new version keeps as its description. Use it when the voice is close; use Generate
  when it is wrong at the root. Only the voice's holder can remix, and only while it is in their
  account. **Remix vN by hand** under **⋯** opens the form for the changes and the new voice's prompt. The settings button
  beside Remix sets prompt strength (0 keeps the voice, 1 follows the changes), guidance (lower is
  freer, high can sound artificial), loudness and seed (the same seed and inputs give the same
  voice); the browser keeps them for every remix. A remix costs about the preview text's length in
  credits, and ElevenLabs may return fewer previews than Voice Design's three.
- On the **Needs work** filter, **Generate all from reviews** runs Generate from review on every slot
  shown, one at a time, after asking with the total ElevenLabs cost. A slot whose design fails keeps
  Gemini's draft in its form.
- Filter the page by **No design**, **Pending**, **Needs work** and **Good**, and search slots, NPCs,
  prompts and notes.
- Accounts cap custom voices. **Delete from ElevenLabs** on a version you will not use frees the slot;
  its audio stays here. A voice renamed into a slot since is refused, as it may be live.

## Ask players

Players' opinions help you judge a voice. You make the final call.

- **Show to players** on a sampled version puts its three sample lines on the language's public
  **Listen** page (`/<lang>/listen`). Anyone, signed in or not, answers **Does this fit the
  character?** with Fits, Close, Doesn't fit or Skip, and can add a note. Each slot shows one
  version: the one shown last. Showing an older version again rolls back to it.
- Every press starts a fresh round of votes. A player's second vote in a round replaces the first.
- A showing keeps the lines it played. A version players hear can still be voiced again: the new
  lines show on the workbench, players keep hearing and voting on the shown ones, and **Show again**
  puts the new lines in front of them as a fresh round. It cannot be saved as another voice while
  shown; show another version first.
- Each version card lists every round's counts and notes, which only people who design voices in
  the language can see. **Hide** removes a spam note; its vote still counts.
- Tick **Use for the next version** on the notes worth acting on, then give your verdict: the
  ticked notes are kept with it, as they read then, and **Generate** and **Remix from review** hand
  every note picked in the version's verdicts to Gemini beside your own.
- Filter the page by what players say about the version they hear now: **Mostly doesn't fit**,
  **Mixed**, **Mostly fits** or **No votes yet**. "Mostly" is more than half of the answers given;
  skips count for nothing.
- Listen reads the language's first team (the one with plain packs), whoever is looking.
- When a slot is shown again, everyone who voted in an earlier round (Skip aside) gets an email,
  once a day at 17:00 UTC, listing every voice shown again since the last one. Signed-in voters are
  emailed at their account's address. Anonymous voters give an address on the page and confirm it
  first. Every email has a one-click unsubscribe. The emails go out from the droplet. **Send now**
  on the site admin's Users page sends everything waiting at once.

## Players' own voices

Players who design voices themselves can send them on their own page, `/listen/offer`, which
**Send a voice** at the top of the **Listen** page opens. Link to it directly, with the language in
front (`/deDE/listen/offer`). It takes an account.

- One voice: choose it and upload an MP3. Several: a zip with one MP3 per voice, named after it
  (`orc-male-shady.mp3`); **Copy voice names** gives the list. At most 10 MB and 3 minutes each, and
  200 a day per account.
- With each comes an ElevenLabs share link and the prompt, both optional. A sample alone cannot voice
  lines, and a voice ID works only in its owner's account, so the link is what makes a voice usable.
- The sender confirms the voice is their own design and copies no real person or game audio.
- Offers wait on `/voices/design`: **Player voices** filters to the slots that have some, and an open
  slot lists each with its sample, sender, link and prompt. Players never hear them.
- To use one, open its link, add the voice to your ElevenLabs account, then press **Use an ElevenLabs
  voice** on the slot. It becomes the next version: voice its lines and show it to players as any other.
- **Dismiss** takes an offer off the page and keeps its row (`voice_offer`). Sending a voice again
  replaces the sender's earlier one.
- Offers go to the language's first team, as Listen's votes do. Where that is a voice actor team,
  Listen does not show the button and `/listen/offer` leads back to Listen.

## 6. Make it the slot's voice

The workbench never changes a slot's live voice. Once a version is good, rename its voice into the
slot on `/voices` (the account voice picker). That re-voices every line of the slot, which is its
own decision.

## Costs

- **Designing:** about the preview text's length in credits for each of the three previews.
- **Sampling:** the three lines' characters at your model's rate; the page shows both before you press.
- **Comparing and revising:** a few cents of Gemini each. Measuring is free.
- **Claude in What's different:** a few cents of Anthropic each.
- Everything spends through the site with the presser's own keys. Nothing in the repo spends credits.

## openSMILE on the droplet

Measurements come from `apps/web/scripts/voice_measure.py`, run by the site with the interpreter in
`VOICE_ANALYSIS_PYTHON` (set in `shared/app.env`; the script path comes from `VOICE_ANALYSIS_SCRIPT`,
which `deploy/web/ecosystem.config.js` points at the release). That Python needs `opensmile` for
pitch, roughness, brightness and formants, `librosa` and `numpy` for s-level, room, level,
duration, pauses and intonation, `matplotlib` for the picture Claude reads, and ffmpeg on the path for mp3. Each part runs
when its library is there; unset or failing, the page works without measurements, and Claude asks
with whichever of the picture and the numbers it has, or not at all. Test the helper with `python -m pytest apps/web/scripts/test_voice_measure.py`.

## Designs made before this page

The designs made with scratch scripts (a `voices/` folder of `<slot>-v<n>/` folders, each with
`meta.json`, `preview<k>.mp3` and `line<k>.mp3`, and a `reviews.json` beside `voices/`) come in through
the **Import** panel at the foot of the page, which only admins see. Pick the scratch folder that
holds both; the page sends one version at a time and skips any already there, so it can be run again.
Each version keeps its prompt, previews with their measurements, chosen preview, sample lines, note,
Gemini's description (archetype, and what it heard for a revision) and every verdict in order, with
best preview and per-clip marks. A version whose voice was deleted from ElevenLabs
(`voice_deleted`) comes in as deleted. The `live-line` files are ignored: live takes come from the
site. The imported voices stay in the admin's account, who is their holder.
