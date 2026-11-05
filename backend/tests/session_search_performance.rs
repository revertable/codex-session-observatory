//! Opt-in, synthetic, warm-cache comparison of the public snapshot search path.
//! Run this unchanged on the baseline and candidate revisions in release mode.
use backend::session::{navigator::collect_snapshot, search::search_snapshot};
use serde_json::json;
use std::{fs, path::PathBuf, time::Instant};

const ORDINARY_TITLE: &str =
    "Synthetic ordinary session 검색 제목 with multilingual text and literal [x].";

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/search-performance");
        fs::create_dir_all(&base).unwrap();
        for id in 0.. {
            let path = base.join(format!("{}-{id}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("create synthetic fixture: {error}"),
            }
        }
        unreachable!()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.0) {
            eprintln!("Synthetic search fixture cleanup failed: {error}");
        }
    }
}

#[test]
#[ignore = "synthetic performance measurement; run explicitly with --release --ignored --nocapture"]
fn compare_snapshot_search() {
    assert!(
        !cfg!(debug_assertions),
        "measure an optimized release build"
    );
    let mut measurements = Vec::new();
    for messages in [64, 512] {
        let fixture = Fixture::new();
        let sessions = fixture.0.join("sessions/2026/11/01");
        fs::create_dir_all(&sessions).unwrap();
        let mut logical_bytes = 0;
        let mut stored_bytes = 0;
        let ordinary_content = "Synthetic conversation text for session search measurement. 한글 문장과 English text. ".repeat(4);
        for index in 0..160 {
            let mut text = json!({"type":"session_meta","payload":{
                "id":format!("synthetic-{index:03}"), "thread_source":"user",
                "timestamp":"2026-11-01T00:00:00Z"
            }})
            .to_string()
                + "\n";
            for message in 0..messages {
                let role = if message % 2 == 0 {
                    "user_message"
                } else {
                    "agent_message"
                };
                let content = if message == messages - 2 {
                    "Final synthetic request with needle."
                } else {
                    ordinary_content.as_str()
                };
                text.push_str(
                    &json!({"type":"event_msg","payload":{
                        "type":role, "message":content
                    }})
                    .to_string(),
                );
                text.push('\n');
            }
            logical_bytes += text.len();
            let (name, bytes) = if index % 2 == 0 {
                (
                    format!("{index}.jsonl.zst"),
                    zstd::stream::encode_all(text.as_bytes(), 3).unwrap(),
                )
            } else {
                (format!("{index}.jsonl"), text.into_bytes())
            };
            stored_bytes += bytes.len();
            fs::write(sessions.join(name), bytes).unwrap();
        }
        let source = collect_snapshot(&fixture.0).unwrap();
        assert_eq!(source.items.len(), 160);
        for (title_percent, query) in [
            (0, "needle"),
            (50, "needle"),
            (100, "needle"),
            (0, "absent"),
        ] {
            let mut source = source.clone();
            for (index, item) in source.items.iter_mut().enumerate() {
                item.title = if index < 160 * title_percent / 100 {
                    "Synthetic NEEDLE session 검색 제목 with multilingual text and literal [x]."
                        .into()
                } else {
                    ORDINARY_TITLE.into()
                };
            }
            let run = || {
                let start = Instant::now();
                let (result, scanned, unreadable) =
                    search_snapshot(&source, query, || true, |_| {}).unwrap();
                let elapsed = start.elapsed().as_secs_f64() * 1000.0;
                assert_eq!(scanned, 160);
                assert_eq!(unreadable, 0);
                assert_eq!(
                    result.items,
                    if query == "needle" {
                        source.items.clone()
                    } else {
                        vec![]
                    }
                );
                elapsed
            };
            for _ in 0..3 {
                run();
            }
            let samples = (0..21).map(|_| run()).collect::<Vec<_>>();
            let mut sorted = samples.clone();
            sorted.sort_by(f64::total_cmp);
            let row = json!({
                "sessions":160, "messages_per_session":messages,
                "logical_bytes":logical_bytes, "stored_bytes":stored_bytes,
                "compressed_sessions":80, "title_match_percent":title_percent,
                "query":query, "warmups":3, "samples_ms":samples,
                "median_ms":sorted[10], "min_ms":sorted[0], "max_ms":sorted[20]
            });
            println!("{row}");
            measurements.push(row);
        }
    }
    let label = std::env::var("OBSERVATORY_SEARCH_BENCH_LABEL").unwrap_or_else(|_| "latest".into());
    assert!(label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    let output = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join(format!("target/search-performance/{label}.json"));
    fs::write(output, serde_json::to_vec_pretty(&measurements).unwrap()).unwrap();
}

/// Isolates the newly added work when every title misses. This excludes all
/// filesystem and parser work and is reported separately from full search time.
#[test]
#[ignore = "supporting title-check microbenchmark; run explicitly in release mode"]
fn title_miss_check_cost() {
    use std::hint::black_box;
    assert!(!cfg!(debug_assertions));
    let titles = vec![ORDINARY_TITLE.to_owned(); 160];
    let iterations = 10_000;
    let run = |check: bool| {
        let start = Instant::now();
        for _ in 0..iterations {
            for title in &titles {
                let title = black_box(title);
                let needle = black_box("needle");
                if check {
                    black_box(title.to_lowercase().contains(needle));
                }
            }
        }
        start.elapsed().as_secs_f64() * 1000.0 / f64::from(iterations)
    };
    run(false);
    run(true);
    let mut samples = Vec::new();
    for index in 0..21 {
        let (control, checked) = if index % 2 == 0 {
            (run(false), run(true))
        } else {
            let checked = run(true);
            (run(false), checked)
        };
        samples.push(checked - control);
    }
    let mut sorted = samples.clone();
    sorted.sort_by(f64::total_cmp);
    let row = json!({"sessions":160, "iterations_per_sample":iterations,
        "samples_ms_per_search":samples, "median_ms_per_search":sorted[10],
        "min_ms_per_search":sorted[0], "max_ms_per_search":sorted[20]});
    println!("{row}");
    let output = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/search-performance");
    fs::create_dir_all(&output).unwrap();
    fs::write(
        output.join("title-miss-check.json"),
        serde_json::to_vec_pretty(&row).unwrap(),
    )
    .unwrap();
}
