//! Read-only title-first search with parser-grounded YOU-message fallback.
use super::{
    load_selected_file,
    navigator::{NavigatorSnapshot, resolve_snapshot_item},
};
use crate::{
    api::{ApiResult, ErrorResponseDto, navigator::SessionPageDto},
    domain::RenderedEntryKind,
};
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct SearchProgress {
    pub scanned: usize,
    pub total: usize,
    pub unreadable: usize,
}

#[derive(Debug, Serialize)]
pub struct SearchResult {
    pub page: SessionPageDto,
    pub scanned: usize,
    pub unreadable: usize,
}

pub fn search_snapshot(
    source: &NavigatorSnapshot,
    query: &str,
    current: impl Fn() -> bool,
    mut progress: impl FnMut(SearchProgress),
) -> ApiResult<(NavigatorSnapshot, usize, usize)> {
    let needle = query.trim().to_lowercase();
    let mut result = source.clone();
    result.items.clear();
    let mut unreadable = 0;
    let mut scanned = 0;
    for item in &source.items {
        if !current() {
            return Err(ErrorResponseDto::new(
                "navigator_search_superseded",
                "A newer search was requested.",
            ));
        }
        // A snapshot title match needs no source I/O or parser fallback.
        if needle.is_empty() || item.title.to_lowercase().contains(&needle) {
            result.items.push(item.clone());
        } else {
            // Validate the immutable entry again before opening a potentially replaced source.
            let parsed = resolve_snapshot_item(source, item)
                .and_then(|path| load_selected_file(&path).map_err(ErrorResponseDto::from_io));
            match parsed {
                Ok(loaded) => {
                    let parsed = loaded.into_compatible_chat_log();
                    if parsed.entries.iter().enumerate().any(|(index, entry)| {
                        let content = parsed
                            .session_provenance
                            .message_access
                            .get(index)
                            .and_then(Option::as_ref)
                            .and_then(|access| access.display_content.as_deref())
                            .unwrap_or(&entry.content);
                        entry.kind == RenderedEntryKind::You
                            && content.to_lowercase().contains(&needle)
                    }) {
                        result.items.push(item.clone());
                    }
                }
                Err(_) => unreadable += 1,
            }
        }
        scanned += 1;
        if scanned == 1 || scanned % 16 == 0 || scanned == source.items.len() {
            progress(SearchProgress {
                scanned,
                total: source.items.len(),
                unreadable,
            });
        }
    }
    if unreadable > 0 {
        result
            .diagnostics
            .warnings
            .push("search_files_unreadable".into());
    }
    Ok((result, scanned, unreadable))
}
