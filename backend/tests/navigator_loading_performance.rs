//! Synthetic initial snapshot loading benchmark. Run unchanged before/after.
use backend::session::navigator::{NavigatorService, collect_snapshot};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{fs, path::PathBuf, time::Instant};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/navigator-performance");
        fs::create_dir_all(&base).unwrap();
        for id in 0.. {
            let path = base.join(format!("{}-{id}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("create fixture: {error}"),
            }
        }
        unreachable!()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        use std::io::Write;
        if let Err(error) = fs::remove_dir_all(&self.0) {
            let _ = writeln!(
                std::io::stderr().lock(),
                "Synthetic fixture cleanup failed: {error}"
            );
        }
    }
}

#[test]
#[ignore = "synthetic loading benchmark; requires --release and explicit --ignored"]
fn initial_loading() {
    assert!(!cfg!(debug_assertions));
    let mut rows = Vec::new();
    for (count, messages, database) in [
        (160, 64, false),
        (160, 512, false),
        (160, 512, true),
        (640, 64, true),
    ] {
        let f = Fixture::new();
        let root = f.0.join("sessions/2026/11/01");
        fs::create_dir_all(&root).unwrap();
        let db = database.then(|| {
            let db = Connection::open(f.0.join("state_5.sqlite")).unwrap();
            db.execute_batch("CREATE TABLE threads(id TEXT PRIMARY KEY, name TEXT, title TEXT, created_at_ms INTEGER)").unwrap();
            db
        });
        let content =
            "Synthetic English and 한글 conversation for loading measurements. ".repeat(6);
        let mut logical_bytes = 0;
        let mut stored_bytes = 0;
        for index in 0..count {
            let id = format!("synthetic-{index:04}");
            let mut text = json!({"type":"session_meta","timestamp":"2026-11-01T01:00:00Z",
                "payload":{"id":id,"thread_source":"user","timestamp":"2026-11-01T00:00:00Z"}})
            .to_string()
                + "\n";
            for message in 0..messages {
                text.push_str(&json!({"type":"event_msg","timestamp":"2026-11-02T00:00:00Z",
                    "payload":{"type":if message % 2 == 0 {"user_message"} else {"agent_message"},"message":content}}).to_string());
                text.push('\n');
            }
            logical_bytes += text.len();
            let bytes = if index % 2 == 0 {
                zstd::stream::encode_all(text.as_bytes(), 3).unwrap()
            } else {
                text.into_bytes()
            };
            stored_bytes += bytes.len();
            fs::write(
                root.join(format!(
                    "{index}.jsonl{}",
                    if index % 2 == 0 { ".zst" } else { "" }
                )),
                bytes,
            )
            .unwrap();
            if let Some(db) = &db {
                db.execute(
                    "INSERT INTO threads VALUES(?1,?2,NULL,?3)",
                    rusqlite::params![id, format!("Synthetic session {index}"), 100_000 - index],
                )
                .unwrap();
            }
        }
        drop(db);
        let run = || {
            let start = Instant::now();
            let snapshot = collect_snapshot(&f.0).unwrap();
            let elapsed = start.elapsed().as_secs_f64() * 1000.0;
            let service = NavigatorService::default();
            let page = service
                .install(service.begin_reload(), snapshot.clone())
                .unwrap();
            assert_eq!(snapshot.items.len(), count as usize);
            assert_eq!(page.items, snapshot.items[..20]);
            assert_eq!(page.total, count as usize);
            assert_eq!(snapshot.diagnostics.unreadable_files, 0);
            let projection = snapshot
                .items
                .iter()
                .enumerate()
                .map(|(index, item)| {
                    assert_eq!(
                        item.thread_id.as_deref(),
                        Some(format!("synthetic-{index:04}").as_str())
                    );
                    let mut value = serde_json::to_value(item).unwrap();
                    let fields = value.as_object_mut().unwrap();
                    // Paths are process-specific; activity is intentionally removed by the candidate.
                    for key in [
                        "path",
                        "last_conversation_at_ms",
                        "last_conversation_at_source",
                    ] {
                        fields.remove(key);
                    }
                    value
                })
                .collect::<Vec<Value>>();
            (
                elapsed,
                projection,
                serde_json::to_value(snapshot.diagnostics).unwrap(),
            )
        };
        for _ in 0..3 {
            run();
        }
        let mut samples = Vec::new();
        let mut expected = None;
        for _ in 0..21 {
            let (elapsed, projection, diagnostics) = run();
            let result = json!({"items":projection,"diagnostics":diagnostics});
            if let Some(expected) = &expected {
                assert_eq!(&result, expected);
            } else {
                expected = Some(result);
            }
            samples.push(elapsed);
        }
        let mut sorted = samples.clone();
        sorted.sort_by(f64::total_cmp);
        let mut row = json!({"sessions":count,"messages_per_session":messages,"database":database,
            "logical_bytes":logical_bytes,"stored_bytes":stored_bytes,"warmups":3,
            "samples_ms":samples,"median_ms":sorted[10],"min_ms":sorted[0],"max_ms":sorted[20]});
        println!("{row}");
        row["projection"] = expected.unwrap();
        rows.push(row);
    }
    let label =
        std::env::var("OBSERVATORY_LOADING_BENCH_LABEL").unwrap_or_else(|_| "latest".into());
    assert!(!label.is_empty() && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    let output = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join(format!("target/navigator-performance/{label}.json"));
    fs::write(output, serde_json::to_vec_pretty(&rows).unwrap()).unwrap();
}
