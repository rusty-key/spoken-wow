use regex::Regex;
use std::sync::LazyLock;

const SPOKEN: &[&str] = &[
    "Spoken",
    "Spoken_Quests",
    "Spoken_Conversations",
    "Spoken_Places",
    "Spoken_Readables",
    "Spoken_Bosses",
    "Spoken_NPCs",
    "SpokenContributions",
];

static ID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(quests|places|readables|bosses)-audio(?:-(alliance|horde|shared|gossip))?(?:-([a-z]{2}[A-Z]{2})(?:-([a-z][a-z0-9-]{1,40}))?)?$").unwrap()
});

#[derive(Clone)]
pub struct Product {
    pub id: String,
    pub folders: Vec<String>,
    pub legacy: Vec<String>,
}

impl Product {
    pub fn from_id(id: String) -> Option<Self> {
        if id == "spoken" {
            return Some(Self {
                id,
                folders: SPOKEN.iter().map(|name| (*name).into()).collect(),
                legacy: vec![],
            });
        }
        let parts = ID.captures(&id)?;
        let section = parts.get(1)?.as_str();
        let side = parts.get(2).map(|m| m.as_str());
        let lang = parts.get(3).map(|m| m.as_str());
        let team = parts.get(4).map(|m| m.as_str());
        if (lang == Some("enUS") && team.is_none()) || (section != "quests" && side.is_some()) {
            return None;
        }
        let suffix = match (lang, team) {
            (Some(lang), Some(team)) => format!("_{lang}_{team}"),
            (Some(lang), None) => format!("_{lang}"),
            _ => String::new(),
        };
        let bases: &[&str] = match (section, side) {
            ("places", _) => &["SpokenPlacesAudio"],
            ("readables", _) => &["SpokenReadablesAudio"],
            ("bosses", _) => &["SpokenBossesAudio"],
            (_, Some("alliance")) => &["SpokenQuestsAudioAlliance"],
            (_, Some("horde")) => &["SpokenQuestsAudioHorde"],
            (_, Some("shared")) => &["SpokenQuestsAudioShared"],
            (_, Some("gossip")) => &["SpokenQuestsAudioGossip"],
            _ => &[
                "SpokenQuestsAudioAlliance",
                "SpokenQuestsAudioHorde",
                "SpokenQuestsAudioShared",
                "SpokenQuestsAudioGossip",
            ],
        };
        let legacy = match (team, section, side, lang) {
            (None, "places", _, _) => Some("SpokenZonesAudio"),
            (None, "readables", _, _) => Some("SpokenBooksAudio"),
            (None, "quests", None, Some(_)) => Some("SpokenQuestsAudio"),
            _ => None,
        };
        Some(Self {
            folders: bases.iter().map(|base| format!("{base}{suffix}")).collect(),
            legacy: legacy
                .map(|base| format!("{base}{suffix}"))
                .into_iter()
                .collect(),
            id,
        })
    }

    pub fn allowed(&self) -> impl Iterator<Item = &String> {
        self.folders.iter().chain(&self.legacy)
    }

    pub fn spoken(&self) -> bool {
        self.id == "spoken"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_authority_follows_the_product_id() {
        assert!(Product::from_id("places-audio-shared-deDE".into()).is_none());
        assert!(Product::from_id("places-audio-deDE-../other".into()).is_none());
        let places = Product::from_id("places-audio-deDE".into()).unwrap();
        assert_eq!(places.folders, ["SpokenPlacesAudio_deDE"]);
        assert_eq!(places.legacy, ["SpokenZonesAudio_deDE"]);
        let team = Product::from_id("quests-audio-shared-enUS-my-team".into()).unwrap();
        assert_eq!(team.folders, ["SpokenQuestsAudioShared_enUS_my-team"]);
        assert!(team.legacy.is_empty());
    }
}
