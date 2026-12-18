//! Read-only loading probe. Prints aggregate timing, IPC size and peak memory.
use std::{env, time::Instant};
fn main() {
    let path = env::args()
        .nth(1)
        .expect("usage: message_loading_probe <synthetic.jsonl>");
    let started = Instant::now();
    let response = backend::api::parse_selected_file(backend::api::ParseRequestDto {
        path,
        filter: Default::default(),
    })
    .expect("load source");
    let load_ms = started.elapsed().as_millis();
    let dto = serde_json::to_vec(&response).expect("serialize DTO");
    let images: usize = response
        .parsed_chat_log
        .transcript_blocks
        .iter()
        .filter_map(|block| block.access.as_ref())
        .map(|access| access.images.len())
        .sum();
    let threads: usize = response
        .parsed_chat_log
        .transcript_blocks
        .iter()
        .filter_map(|block| block.access.as_ref())
        .map(|access| access.created_threads.len())
        .sum();
    println!("image_references={images} created_session_references={threads}");
    println!(
        "messages={} load_ms={} ipc_bytes={} peak_working_set_bytes={}",
        response.parsed_chat_log.transcript_blocks.len(),
        load_ms,
        dto.len(),
        peak_memory()
    );
}

#[cfg(windows)]
fn peak_memory() -> usize {
    #[repr(C)]
    struct Counters {
        cb: u32,
        page_faults: u32,
        peak_working_set: usize,
        working_set: usize,
        peak_paged_pool: usize,
        paged_pool: usize,
        peak_nonpaged_pool: usize,
        nonpaged_pool: usize,
        pagefile: usize,
        peak_pagefile: usize,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> *mut std::ffi::c_void;
        fn K32GetProcessMemoryInfo(
            process: *mut std::ffi::c_void,
            counters: *mut Counters,
            size: u32,
        ) -> i32;
    }
    let mut counters: Counters = unsafe { std::mem::zeroed() };
    counters.cb = std::mem::size_of::<Counters>() as u32;
    // Both buffers and the pseudo-handle belong to this probe process.
    if unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, counters.cb) } != 0 {
        counters.peak_working_set
    } else {
        0
    }
}
#[cfg(not(windows))]
fn peak_memory() -> usize {
    0
}
