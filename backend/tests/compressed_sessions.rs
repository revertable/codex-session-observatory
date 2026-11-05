use backend::{
    api::{self, FilterDto, LocateParentSessionRequestDto, ParseRequestDto},
    session::{
        self,
        locator::{self, SessionLocation},
        source,
    },
};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

const ID: &str = "11111111-2222-4333-8444-555555555555";
const CHILD: &str = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        static NEXT_ID: AtomicU64 = AtomicU64::new(0);
        Self::new_in(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("target/compressed-tests"),
            &NEXT_ID,
        )
        .expect("create compressed session fixture")
    }
    fn new_in(base: &Path, next_id: &AtomicU64) -> io::Result<Self> {
        fs::create_dir_all(base)?;
        loop {
            let id = next_id.fetch_add(1, Ordering::Relaxed);
            let root = base.join(format!("{}-{id}", std::process::id()));
            // Only a successful atomic create grants ownership of this path.
            match fs::create_dir(&root) {
                Ok(()) => return Ok(Self(root)),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }
    }
    fn write(&self, relative: &str, bytes: &[u8]) -> PathBuf {
        let path = self.0.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, bytes).unwrap();
        path
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.0) {
            // Reporting must also tolerate a closed or unavailable stderr.
            let _ = writeln!(
                io::stderr().lock(),
                "Failed to remove compressed session fixture {}: {error}",
                self.0.display()
            );
        }
    }
}

#[test]
fn fixture_creation_preserves_existing_paths() {
    let owner = Fixture::new();
    let next_id = AtomicU64::new(0);
    let first = Fixture::new_in(&owner.0, &next_id).unwrap();
    let marker = first.write("marker", b"first fixture");
    let blocked = owner.0.join(format!("{}-1", std::process::id()));
    fs::write(&blocked, b"existing file").unwrap();

    // Simulate stale entries after a process ID is reused.
    next_id.store(0, Ordering::Relaxed);
    let second = Fixture::new_in(&owner.0, &next_id).unwrap();
    assert_ne!(first.0, second.0);
    drop(second);
    assert_eq!(fs::read(marker).unwrap(), b"first fixture");
    assert_eq!(fs::read(blocked).unwrap(), b"existing file");
}

#[test]
fn concurrent_fixtures_keep_independent_contents_and_cleanup() {
    let owner = Fixture::new();
    let next_id = AtomicU64::new(0);
    let mut fixtures = std::thread::scope(|scope| {
        let workers = (0..8)
            .map(|_| {
                scope.spawn(|| {
                    (0..8)
                        .map(|_| {
                            let fixture = Fixture::new_in(&owner.0, &next_id).unwrap();
                            fixture.write("marker", b"owned");
                            fixture
                        })
                        .collect::<Vec<_>>()
                })
            })
            .collect::<Vec<_>>();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().unwrap())
            .collect::<Vec<_>>()
    });
    let paths = fixtures
        .iter()
        .map(|fixture| fixture.0.clone())
        .collect::<std::collections::HashSet<_>>();
    assert_eq!(paths.len(), 64);
    let removed = fixtures.pop().unwrap();
    let removed_path = removed.0.clone();
    drop(removed);
    assert!(!removed_path.exists());
    for fixture in &fixtures {
        assert_eq!(fs::read(fixture.0.join("marker")).unwrap(), b"owned");
    }
    drop(fixtures);
    assert!(paths.iter().all(|path| !path.exists()));
}

#[cfg(windows)]
#[test]
fn fixture_cleanup_failure_preserves_the_original_panic() {
    use std::os::windows::fs::OpenOptionsExt;
    let fixture = Fixture::new();
    let root = fixture.0.clone();
    let path = fixture.write("locked", b"keep for diagnosis");
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    let panic = std::panic::catch_unwind(move || {
        let _fixture = fixture;
        panic!("original test failure");
    })
    .unwrap_err();
    assert_eq!(panic.downcast_ref::<&str>(), Some(&"original test failure"));
    assert!(root.exists());
    drop(lock);
    assert_eq!(fs::read(path).unwrap(), b"keep for diagnosis");
    fs::remove_dir_all(root).unwrap();
}

fn ordinary() -> String {
    format!("{{\"type\":\"session_meta\",\"payload\":{{\"id\":\"{ID}\",\"source\":\"cli\"}}}}\n")
        + "{\"timestamp\":\"2026-10-20T01:00:00Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"user_message\",\"message\":\"synthetic request **bold**\"}}\n"
        + "{\"timestamp\":\"2026-10-20T01:00:10Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"agent_message\",\"message\":\"synthetic response\"}}\n"
}
fn guardian() -> String {
    format!(
        "{{\"type\":\"session_meta\",\"payload\":{{\"id\":\"{CHILD}\",\"parent_thread_id\":\"{ID}\",\"thread_source\":\"guardian_review\"}}}}\n"
    ) + &ordinary()
}
fn compressed(text: &str) -> Vec<u8> {
    zstd::stream::encode_all(text.as_bytes(), 3).unwrap()
}
fn parse(path: &Path) -> api::ParseResponseDto {
    api::parse_selected_file(ParseRequestDto {
        path: path.to_string_lossy().into_owned(),
        filter: FilterDto::default(),
    })
    .unwrap()
}

#[test]
fn plain_and_compressed_use_identical_identity_classification_and_transcript() {
    let f = Fixture::new();
    for (label, text) in [(ID, ordinary()), (CHILD, guardian())] {
        let plain = f.write(&format!("plain/{label}.jsonl"), text.as_bytes());
        let packed = f.write(&format!("packed/{label}.jsonl.zst"), &compressed(&text));
        let a = parse(&plain);
        let b = parse(&packed);
        assert_eq!(a.session, b.session);
        assert_eq!(a.parsed_chat_log.to_json(), b.parsed_chat_log.to_json());
        assert_eq!(a.source.session_id, b.source.session_id);
        if label == CHILD {
            assert!(b.parsed_chat_log.transcript_blocks.is_empty());
            assert!(!b.session.capabilities.can_export_worklog);
        }
    }
}

#[test]
fn refresh_resolves_both_directions_and_prefers_plain_siblings() {
    let f = Fixture::new();
    let plain = f.write(&format!("{ID}.jsonl"), ordinary().as_bytes());
    let expected = parse(&plain).parsed_chat_log.to_json();
    let packed = f.write(&format!("{ID}.jsonl.zst"), &compressed(&ordinary()));
    assert_eq!(source::resolve_path(&packed).unwrap(), plain);
    fs::remove_file(&plain).unwrap();
    assert_eq!(parse(&plain).parsed_chat_log.to_json(), expected);
    assert!(parse(&plain).source.absolute_path.ends_with(".jsonl.zst"));
    f.write(&format!("{ID}.jsonl"), ordinary().as_bytes());
    fs::remove_file(&packed).unwrap();
    assert_eq!(parse(&packed).parsed_chat_log.to_json(), expected);
}

#[test]
fn selected_reader_keeps_compressed_source_when_plain_appears_after_selection() {
    let f = Fixture::new();
    let text = ordinary();
    let packed = f.write("selected.jsonl.zst", &compressed(&text));
    let selected = fs::canonicalize(source::resolve_path(&packed).unwrap()).unwrap();
    let other = ordinary().replace("synthetic request", "new plain request");
    let plain = f.write("selected.jsonl", other.as_bytes());
    let mut decoded = String::new();
    source::open_selected_reader(&selected)
        .unwrap()
        .read_to_string(&mut decoded)
        .unwrap();
    assert_eq!(decoded, text);
    assert_eq!(source::resolve_path(&packed).unwrap(), plain);
    let mut fresh = String::new();
    source::open_reader(&packed)
        .unwrap()
        .read_to_string(&mut fresh)
        .unwrap();
    assert_eq!(fresh, other);
}

#[test]
fn selected_reader_does_not_fall_back_when_either_format_disappears() {
    for packed in [false, true] {
        let f = Fixture::new();
        let name = if packed {
            "selected.jsonl.zst"
        } else {
            "selected.jsonl"
        };
        let text = ordinary();
        let bytes = if packed {
            compressed(&text)
        } else {
            text.as_bytes().to_vec()
        };
        let original = f.write(name, &bytes);
        let selected = source::resolve_path(&original).unwrap();
        if packed {
            f.write("selected.jsonl", text.as_bytes());
        } else {
            f.write("selected.jsonl.zst", &compressed(&text));
        }
        fs::remove_file(original).unwrap();
        let error = source::open_selected_reader(&selected)
            .err()
            .expect("selected file must remain required");
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
        // The sibling is still a valid source for a separate, fresh operation.
        let mut fresh = String::new();
        source::open_reader(&selected)
            .unwrap()
            .read_to_string(&mut fresh)
            .unwrap();
        assert_eq!(fresh, text);
    }
}

#[test]
fn selected_reader_reports_corrupt_compressed_source_even_with_valid_plain_sibling() {
    let f = Fixture::new();
    let packed = f.write("selected.jsonl.zst", b"not zstandard");
    let selected = source::resolve_path(&packed).unwrap();
    f.write("selected.jsonl", ordinary().as_bytes());
    let decoded = (|| -> io::Result<()> {
        source::open_selected_reader(&selected)?.read_to_end(&mut Vec::new())?;
        Ok(())
    })();
    assert!(decoded.is_err());
    assert!(source::open_selected_reader(&f.0).is_err());
}

#[cfg(windows)]
#[test]
fn selected_reader_reports_sharing_violations_without_using_the_other_format() {
    use std::os::windows::fs::OpenOptionsExt;
    for packed in [false, true] {
        let f = Fixture::new();
        let text = ordinary();
        let name = if packed {
            "selected.jsonl.zst"
        } else {
            "selected.jsonl"
        };
        let bytes = if packed {
            compressed(&text)
        } else {
            text.as_bytes().to_vec()
        };
        let original = f.write(name, &bytes);
        let selected = source::resolve_path(&original).unwrap();
        if packed {
            f.write("selected.jsonl", text.as_bytes());
        } else {
            f.write("selected.jsonl.zst", &compressed(&text));
        }
        let _lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&selected)
            .unwrap();
        assert!(source::open_selected_reader(&selected).is_err());
    }
}

#[test]
fn guardian_navigation_finds_compressed_parent_and_deduplicates_siblings() {
    let f = Fixture::new();
    let parent = f.write(
        &format!("sessions/2026/10/20/{ID}.jsonl.zst"),
        &compressed(&ordinary()),
    );
    let child = f.write(
        &format!("sessions/2026/10/21/{CHILD}.jsonl.zst"),
        &compressed(&guardian()),
    );
    let roots = [f.0.join("sessions")];
    assert_eq!(
        locator::locate_session_in_roots(ID, &roots),
        SessionLocation::Found(fs::canonicalize(&parent).unwrap())
    );
    // The transport must inspect a compressed Guardian before searching.
    let result = api::locate_parent_session_for_transport(LocateParentSessionRequestDto {
        current_path: child.to_string_lossy().into_owned(),
        parent_thread_id: ID.into(),
    })
    .unwrap();
    assert!(result.path.is_some());
    let plain = f.write(
        &format!("sessions/2026/10/20/{ID}.jsonl"),
        ordinary().as_bytes(),
    );
    assert_eq!(
        locator::locate_session_in_roots(ID, &roots),
        SessionLocation::Found(fs::canonicalize(plain).unwrap())
    );
}

#[test]
fn malformed_truncated_and_missing_sources_return_errors() {
    let f = Fixture::new();
    let bad = f.write("bad.jsonl.zst", b"not zstandard");
    assert!(session::load_file(&bad).is_err());
    for text in [ordinary(), guardian()] {
        let mut bytes = compressed(&text);
        bytes.pop();
        let cut = f.write("cut.jsonl.zst", &bytes);
        assert!(session::load_file(&cut).is_err());
    }
    assert!(source::open_reader(&f.0.join("missing.jsonl")).is_err());
    assert!(source::open_reader(&f.0).is_err());
    let error = api::parse_selected_file(ParseRequestDto {
        path: bad.to_string_lossy().into_owned(),
        filter: FilterDto::default(),
    })
    .unwrap_err();
    assert_eq!(error.to_json()["error"]["code"], "parse_file_failed");
}

#[test]
fn repeated_reads_do_not_modify_source_or_create_plain_files() {
    let f = Fixture::new();
    let path = f.write(&format!("{ID}.jsonl.zst"), &compressed(&ordinary()));
    let before = fs::metadata(&path).unwrap();
    let bytes = fs::read(&path).unwrap();
    for _ in 0..2 {
        parse(&path);
        let mut decoded = String::new();
        source::open_reader(&path)
            .unwrap()
            .read_to_string(&mut decoded)
            .unwrap();
        assert_eq!(decoded, ordinary());
    }
    let after = fs::metadata(&path).unwrap();
    assert_eq!(bytes, fs::read(&path).unwrap());
    assert_eq!(before.modified().unwrap(), after.modified().unwrap());
    assert_eq!(before.created().ok(), after.created().ok());
    assert_eq!(fs::read_dir(&f.0).unwrap().count(), 1);
    assert!(!source::plain_path(&path).exists());
}

#[cfg(windows)]
#[test]
fn sharing_violation_is_reported_without_falling_back_to_a_sibling() {
    use std::os::windows::fs::OpenOptionsExt;
    let f = Fixture::new();
    let path = f.write("locked.jsonl", ordinary().as_bytes());
    f.write("locked.jsonl.zst", &compressed(&ordinary()));
    let _exclusive = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    assert!(source::open_reader(&path).is_err());
    assert!(session::load_file(&path).is_err());
}

#[test]
fn corrupt_export_and_guardian_export_do_not_create_output() {
    use backend::export::{ExportWorklogRequest, export_worklog};
    let f = Fixture::new();
    for (name, bytes) in [
        ("bad.jsonl.zst", b"broken".to_vec()),
        ("guardian.jsonl.zst", compressed(&guardian())),
    ] {
        let path = f.write(name, &bytes);
        assert!(
            export_worklog(ExportWorklogRequest {
                source_path: path,
                parent_directory: f.0.clone()
            })
            .is_err()
        );
        assert!(!f.0.join("codex-worklog").exists());
    }
}

/// Opt-in local compatibility check. No private fixture or body is persisted or
/// included in assertion output.
#[test]
#[ignore = "requires OBSERVATORY_SESSION_SMOKE_PATH pointing to a private compressed sample"]
fn local_compressed_sample_is_read_only_and_matches_in_memory_loading() {
    let path =
        PathBuf::from(std::env::var_os("OBSERVATORY_SESSION_SMOKE_PATH").expect("sample path"));
    assert!(source::is_compressed(&path));
    let before = fs::metadata(&path).unwrap();
    let original = fs::read(&path).unwrap();
    let mut decoded = Vec::new();
    source::open_reader(&path)
        .unwrap()
        .read_to_end(&mut decoded)
        .unwrap();
    let actual = session::load_file(&path).unwrap();
    assert!(
        actual == session::load_bytes(&decoded),
        "decoded and streamed session results differ"
    );
    let after = fs::metadata(&path).unwrap();
    assert!(original == fs::read(&path).unwrap(), "source bytes changed");
    assert_eq!(before.modified().unwrap(), after.modified().unwrap());
    assert_eq!(before.created().ok(), after.created().ok());
    assert!(
        !source::plain_path(&path).exists(),
        "plain file was materialized"
    );
}
