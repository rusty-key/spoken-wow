use std::time::{Duration, Instant};

pub(crate) fn timed<T>(work: impl FnOnce() -> T) -> (Duration, T) {
    let start = Instant::now();
    let result = work();
    (start.elapsed(), result)
}

pub(crate) fn measure(name: &str, mut trial: impl FnMut() -> Duration) {
    const WARMUPS: usize = 3;
    const TRIALS: usize = 20;

    for _ in 0..WARMUPS {
        trial();
    }
    let mut samples: Vec<_> = (0..TRIALS)
        .map(|_| trial().as_secs_f64() * 1000.0)
        .collect();
    samples.sort_by(f64::total_cmp);
    let median = (samples[TRIALS / 2 - 1] + samples[TRIALS / 2]) / 2.0;
    let p95 = samples[(TRIALS * 95).div_ceil(100) - 1];
    println!("{name} ({TRIALS} runs): {median:.3} ms median, {p95:.3} ms p95");
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "performance benchmark"]
fn benchmark_game_discovery() {
    use spoken_game_discovery::scan;
    let fixture = tempfile::tempdir().unwrap();
    let games = fixture.path().join("Games");
    let direct = games.join("World of Warcraft/_forever_");
    let era = games.join("battlenet/drive_c/Program Files (x86)/World of Warcraft/_classic_era_");
    let manual = fixture.path().join("Custom/_anniversary_");
    for root in [&direct, &era, &manual] {
        std::fs::create_dir_all(root.join("Interface/AddOns")).unwrap();
    }
    for i in 0..64 {
        std::fs::create_dir_all(games.join(format!("other-game-{i}"))).unwrap();
    }
    measure("Discover two automatic and one manual game folder", || {
        let (elapsed, found) = timed(|| scan(fixture.path(), std::slice::from_ref(&manual)));
        for expected in [&direct, &era, &manual] {
            assert_eq!(
                found.iter().filter(|game| &game.root == expected).count(),
                1
            );
        }
        elapsed
    });
}
