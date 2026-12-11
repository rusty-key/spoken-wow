use regex::Regex;
use std::{cmp::Ordering, sync::LazyLock};

static VERSION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^v?([0-9]+(?:\.[0-9]+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$").unwrap()
});

pub struct Version<'a> {
    core: Vec<&'a str>,
    pre: Vec<&'a str>,
}

impl<'a> Version<'a> {
    pub fn parse(value: &'a str) -> Option<Self> {
        let parts = VERSION.captures(value.trim())?;
        Some(Self {
            core: parts.get(1)?.as_str().split('.').collect(),
            pre: parts
                .get(2)
                .map(|m| m.as_str().split('.').collect())
                .unwrap_or_default(),
        })
    }

    pub fn prerelease(&self) -> bool {
        !self.pre.is_empty()
    }

    pub fn compare(&self, other: &Self) -> Ordering {
        for i in 0..self.core.len().max(other.core.len()) {
            let left = self.core.get(i).copied().unwrap_or("0");
            let right = other.core.get(i).copied().unwrap_or("0");
            let order = compare_digits(left, right);
            if order != Ordering::Equal {
                return order;
            }
        }
        let stable_order = self.pre.is_empty().cmp(&other.pre.is_empty());
        if stable_order != Ordering::Equal {
            return stable_order;
        }
        self.pre
            .iter()
            .zip(&other.pre)
            .map(|(a, b)| compare_identifier(a, b))
            .find(|&order| order != Ordering::Equal)
            .unwrap_or_else(|| self.pre.len().cmp(&other.pre.len()))
    }
}

fn compare_digits(a: &str, b: &str) -> Ordering {
    let a = a.trim_start_matches('0');
    let b = b.trim_start_matches('0');
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

fn compare_identifier(a: &str, b: &str) -> Ordering {
    let numeric = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    match (numeric(a), numeric(b)) {
        (true, true) => compare_digits(a, b),
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        (false, false) => a.cmp(b),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_manager_version_order() {
        let compare = |a, b| {
            Version::parse(a)
                .unwrap()
                .compare(&Version::parse(b).unwrap())
        };
        assert_eq!(compare("v3.5+build", "3.5.0"), Ordering::Equal);
        assert_eq!(compare("3.5.0-alpha.2", "3.5.0-alpha.10"), Ordering::Less);
        assert_eq!(compare("3.5.0", "3.5.0-alpha.10"), Ordering::Greater);
        assert!(Version::parse("not released").is_none());
    }
}
