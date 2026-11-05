# Performance History and Engineering Decisions

Sections 1–10 preserve performance observations and engineering decisions made before the v2.0.0 release preparation, through product commit `5e086ec`. Later sections record subsequent measurements. Each result describes the referenced revision and test conditions.

For current verification requirements, see [Test Matrix](test-matrix.md). For data flow and state behavior, see the [frontend README](../frontend/README.md).

## 1. Scope and interpretation

The results below were collected on different commits, inputs, runtime configurations, and automation conditions. Compare each result within its recorded test setup, and use current tests to assess present behavior.

The original local reports, measurement artifacts, temporary profiles, screenshots, and comparison binaries were reviewed before the October 25, 2026 cleanup and then removed. This document preserves selected evidence and decisions. Reproducing a measurement requires a fresh setup from the referenced commit and the documented test conditions.

| Period and investigation | Evidence reviewed | Execution context |
| --- | --- | --- |
| Oct 14: file dialogs and process memory | Dialog reports and process observations | Tauri app; sequential runs |
| Oct 14: Refresh lifecycle | Timing, state, lifecycle, and validation summaries | Browser-based App test with a simulated native bridge |
| Oct 14: offscreen rendering | `content-visibility` comparison and trace summaries | Headless Edge |
| Oct 25: 9-A baseline | Code-path analysis, input sizes, process and timing measurements | Actual Tauri EXE; separate Rust/Node supporting tests |
| Oct 25: 9-B-1 | Command-response measurements and output comparisons | Actual Tauri EXE, before/after |
| Oct 25: 9-B-2 | Filter timings, DOM identity, profiles, and output comparisons | Actual Tauri EXE, before/after |
| Oct 25: 9-C | Candidate tests, geometry, text-selection, GUI, and build results | Actual Tauri EXE; auxiliary experiments distinguished |

**Measurement terminology:** MiB means 1,048,576 bytes. Windows *Private Bytes* measures private committed virtual memory. Physical RAM and VRAM are separate metrics. JavaScript heap covers JavaScript allocations within WebView2. Summed *Working Sets* may double-count shared pages. Measure a process-group peak at one point in time. Assess potential memory leaks through repeated observations of retained allocations and release behavior.

CPU seconds are cumulative processor time; they can exceed elapsed time on a multicore system. Script/Layout/Style counters, animation frames, command completion, and Windows message-response probes measure different things. Tooling overhead and accessibility API activity are noted where relevant.

## 2. Earlier investigation: file dialogs and process memory

Commits `e127555` and `955f901` were compared on one Windows desktop with WebView2 155-series. Native file dialogs were opened and cancelled manually before a JSONL session had been selected.

- `e127555`: Rust host Private Bytes rose from 5.48 MiB to 12.95 MiB ten seconds after the first cancellation, and to 13.50 MiB after the second.
- `955f901`: 4.97 MiB before the dialog and 13.17 MiB ten seconds after the first cancellation.
- Shell and file-dialog modules loaded and some remained resident. Per-module heap allocation remained unmeasured.

Both revisions showed similar retained memory after their first dialog use, with a small additional increase after a second cancellation. Long-term leak behavior remained unconfirmed. An unsuccessful development-URL run was excluded from valid comparisons.

A separate process-group comparison used the same selected JSONL, Terminal theme, default YOU/CODEX filters, and a 1220×820 window. Each revision started in a fresh process once; measurements summed the application host and six WebView2 processes identified through parent-process relationships.

| Commit | Private after startup | Private after load | Working Set after startup | Working Set after load |
| --- | ---: | ---: | ---: | ---: |
| `e127555` | 179.8 MiB | 254.1 MiB | 332.3 MiB | 378.3 MiB |
| `955f901` | 200.6 MiB | 266.9 MiB | 350.3 MiB | 423.8 MiB |

Measurements followed manual confirmation of the loaded state, with one sequential run per revision. Run-to-run variation and the cause of the difference remained unmeasured.

## 3. Earlier investigation: Refresh lifecycle and DOM retention

The App and transcript renderers were compared across `e127555`, `ffc6c67`, `bd74a76`, and `49803c4` using a simulated native bridge. Timings cover that browser-based setup. The reported validation covered 288 diagnostic scenarios, 288 timing samples, and 2,455 passing assertions.

For `49803c4`, a same-content Refresh using newly created DTO objects took the following per-theme medians (six samples each): Terminal **57.5 ms**, Markdown **52.3 ms**, DM **68.2 ms**, and DM Dark **55.6 ms**. The App update replaced message sections and bodies; focus within a message, text selection, and horizontal table scrolling were not retained. Toolbar focus was tested separately from message focus. An isolated test also checked attachment retention.

At that revision, the `status === loaded` rendering condition removed message content while loading. The later implementation retains the last successful transcript during loading and failure. In 9-B-2, **20 of 20** sampled message bodies were retained across same-content Refresh. The frontend contract and Refresh regression tests define this updated behavior.

## 4. Earlier investigation: rejecting `content-visibility`

Commit `49803c4` was tested in headless Edge 155-series on a Windows 10 desktop-class system (six-core/twelve-thread CPU, approximately 16 GiB RAM, discrete GPU). The controlled viewport was 1198×722 CSS pixels at device-pixel ratio 1. The input contained 65 normally visible messages and 13 tables. No private transcript content is reproduced here.

Three variants were compared:

- **A:** conventional, fully rendered DOM;
- **B:** `content-visibility: auto`;
- **C:** `content-visibility: auto` with per-theme median measured heights as intrinsic-size fallbacks.

Each A/B and A/C comparison contained 144 samples across four themes, candidate/order combinations, three anchors, and three repetitions. Trace Paint/Raster CPU from a 1600-pixel wheel pass was measured separately from animation-frame intervals and rapid-scroll stability.

- B reduced median Paint CPU by approximately **28.9%** in Markdown, **21.4%** in DM, and **23.7%** in DM Dark, but increased it for the plain-text anchor in all four themes. Aggregate paint savings did not establish a better scrolling experience.
- Animation-frame p95 was approximately **16.8 ms** for both A and B, with no clear improvement; additional Layout/Style work was observed.
- In a separate rapid-scroll pass, Terminal anchor displacement reached **+1,661 px** for B and **+10,057 px** for C. Initial document height and scrollbar extent also changed.
- Sampled Terminal screenshots showed background-only frames in **0/42** A samples, **6/54** B samples, and **5/54** C samples. The counts describe the sampled screenshots; native frame-drop frequency remained unmeasured.
- DOM size, AST size, JavaScript heap, and native application memory gains remained unconfirmed.

**Decision: reject B and C.** Reading position, document geometry, and re-entry stability outweighed the limited paint improvements. Native scrollbar artifact behavior remained unverified.

## 5. Phase 9-A: architecture and EXE baseline

**Baseline commit:** `254e8f1` (Oct 25, 2026).

**Test-system class:** Windows 10 desktop, six-core/twelve-thread CPU, approximately 16 GiB RAM, discrete GPU, local HDD storage, and WebView2 156-series. A 125% Windows display scale was in use; the default WebView viewport was 1360×760 logical pixels. Power and display settings were kept at their existing values. These measurements describe this desktop setup.

The initial synthetic large case was approximately 4.75 MB: 5,000 total messages, 2,500 visible under default filters, and roughly **160,447 HTML elements**. Initial display took **1,346.7 ms**, reloading the same session **314.4–323.2 ms**, and filter changes approximately **900–1,399 ms**. Later foreground/accessibility-active measurements differed substantially: initial display approximately **3.8–3.9 seconds** and filter additions approximately **4.9 seconds**. These batches must not be pooled into one distribution.

At an intended sampling interval of roughly 250 ms, process-group Private Bytes increased from **244.0 MiB** idle to **718.4 MiB** after displaying the large case. A peak near **2,778 MiB** during repeated filter/theme/session transitions was **not** typical idle consumption. After Reset and natural idle, JavaScript heap fell to approximately **2.62 MiB**, while group Private Bytes remained near **776 MiB**, later approximately **731 MiB** after 30 seconds. Live JavaScript data and memory retained by the native runtime, allocator, or accessibility infrastructure were not separately attributed.

Approximately **13.9 million** Windows accessibility API calls were observed in one later run, and approximately **13.77 million** in a fresh run without additional native automation-tool calls. A clean foreground comparison without this influence was not obtained. No particular client was established as the cause. Disabling accessibility support was **not** proposed as an optimization.

### Data flow and optimization candidates

- Plain and compressed JSONL are read through streams with a reusable line buffer. A single extremely long line can still cause a transient memory peak. The code was not found to fully parse every file twice.
- Rust-owned DTO data uses ownership transfer and `Arc` for source text. JSON IPC transport nevertheless duplicates some strings between `entries` and `transcript_blocks`. One supporting DTO experiment reduced **8,759,068 bytes** to **4,541,861 bytes** when retaining only blocks; **the IPC contract remained unchanged**. The approximately 48% reduction describes serialized payload size. Application memory and elapsed-time effects remained unmeasured.
- The complete block array and filtered view share object references. Collection snapshots intentionally retain captured text. AST/segment caches use `WeakMap`; these behaviors were not classified as unnecessary duplication.
- Of 20 surviving messages, only **1/20** message-body DOM nodes were reused after a filter change, compared with **20/20** after Refresh. Stable message identity was a justified optimization candidate.
- At the baseline, synchronous parse and top-level Export commands were candidates for native window-responsiveness measurement. Command structure alone did not establish observed blocking duration.
- Reloading a real set of **29** Navigator sessions took about **1.35 seconds**. Activity scanning serves a purpose; caching or parallelization was left unimplemented pending evidence from larger session sets.
- A Node-only Collection inline-code experiment took approximately **5.9 / 60 / 164 ms** for **512 / 2,048 / 4,096** segments respectively. This did not establish a common UI bottleneck and did not justify a change.

## 6. Phase 9-B-1: native command responsiveness

**Adopted in:** `55d433c`.

The parse and Export file operations in `frontend/src-tauri/src/lib.rs` were moved to `spawn_blocking`. An async mutex is acquired before scheduling a worker, serializing file operations. Its owned guard remains held until the worker finishes, including when the awaiting request is cancelled or a worker panics. Subsequent IPC delivery and rendering proceed outside this mutex.

Synthetic small/medium/large cases contained 100/1,000/5,000 messages, with half normally visible. The **large-noise** input was approximately 55.2 MB, including 48 MiB of non-rendered events; a highly repetitive compressed case was also tested. The actual EXE was measured three times per condition in before/after order and again in reversed order for a supporting comparison.

A native Windows probe measured `WM_NULL` round-trip latency at a target interval of 20 ms. The rightmost column is the **maximum observed probe delay across the three runs**. Command blocking duration and physical mouse-input latency remained unmeasured.

| Operation | Command completion median, before → after | Native probe maximum, before → after |
| --- | ---: | ---: |
| Parse large | 131.9 → 156.1 ms | 31.9 → 31.4 ms |
| Parse large-noise | 185.4 → 226.4 ms | 75.6 → 37.5 ms |
| Parse compressed large-noise | 167.2 → 189.0 ms | 59.9 → 34.9 ms |
| Export large (1,252 files) | 848.8 → 891.0 ms | 326.8 → 3.4 ms |
| Export large-noise | 783.3 → 1,070.7 ms | 348.5 → 2.6 ms |

The reversed-order large-noise comparison also showed native latency improvements: parse **93.3 → 34.3 ms**, Export **396.7 → 2.7 ms**. **The confirmed benefit is native window responsiveness.** Throughput and CPU gains remained unconfirmed. Process-group Private Bytes peaks were **394.9 → 423.5 MiB** in the main comparison and **395.0 → 382.8 MiB** in the reversed one; the memory direction varied between comparisons.

All **15** successful parse-response hashes matched. Across **11,349** paired Export files, **11,325** body-file raw hashes matched, and index/manifest contents matched after excluding generated timestamps. Error, cancellation, overwrite protection, Collection, and Refresh behaviors were preserved. Native folder-dialog cancellation and success were checked through manual interaction.

Verification at that revision: **63 frontend unit**, **19 browser**, **156 backend**, and **10 Tauri** tests passed; static analysis reported no errors or warnings; EXE compilation succeeded. An initial integrated verification run was interrupted by a browser timeout and execution restrictions; the affected required checks subsequently passed when rerun separately. Windows build invocation used `npm.cmd run tauri:build -- --no-bundle` to avoid PowerShell/npm argument-forwarding issues; no product dependency changes were needed.

## 7. Phase 9-B-2: filter calculation and DOM reuse

**Adopted in:** `8c75df0`.

An existing identity based on source path, role, timestamp, content, and duplicate occurrence is now used as the keyed identity for all three transcript renderers. The identity map is reused only while the source block array reference and source path remain unchanged. A new DTO, a different path, or Reset triggers recalculation. No cache retaining previously loaded sessions was introduced.

The main comparison covered small/medium/large inputs, four themes, five role filters toggled on and off, and three repetitions: **360 filter transitions each before and after**. The large input was approximately **5.04 MB**, with 5,000 messages plus 51 system/introduction blocks, and 2,500 messages initially visible. Twelve reversed-order Terminal observations on a fresh profile provided a secondary comparison. Timing ran from interaction through the Svelte update and two animation frames; it was **not** a presented-frame completion measurement.

| Large input, theme | Add Tool calls, before → after | Add Meta, before → after |
| --- | ---: | ---: |
| Terminal | 3,500 → 1,070 ms | 2,878 → 347 ms |
| Markdown | 3,557 → 1,041 ms | 2,991 → 351 ms |
| DM | 3,631 → 1,060 ms | 2,975 → 353 ms |
| DM Dark | 3,765 → 1,045 ms | 2,977 → 357 ms |

Sampled message-body DOM reuse increased from **1/20 to 20/20** across filtering; Refresh remained at **20/20**. Regression checks covered duplicate messages, handlers for moved messages, collapse reset rules, Collection source order and captured-text snapshots, Capture, and Export. Reintroducing previously hidden large message bodies still took approximately **2,192–2,333 ms** after the change.

In the actual EXE sampling profile, identity generation previously accounted for approximately **19 ms per transition** and Markdown DOM construction for roughly **84–94 ms**; filter projection itself was usually **0–1 ms** and was left unchanged. These figures describe sampled activity; a complete wall-time breakdown remained unavailable. Node-only supporting measurements were kept separate.

Across the same 360-transition workload, renderer cumulative CPU time changed from **512.25 to 168.31 seconds**, concurrent process-group Private Bytes peak from **6,826.0 to 3,029.6 MiB**, and observation duration from **1,140.0 to 365.3 seconds**. The test involved tens of millions of Windows accessibility API calls. These peaks describe that automation-heavy workload. Ordinary user memory consumption, baseline requirements, and leak behavior need a separate control run with accessibility tooling inactive.

Verification: **65 unit**, **20 browser**, **156 backend**, and **10 Tauri** tests passed, along with full static and EXE build checks. Two optional tests requiring private local data were not run.

## 8. Phase 9-C: prioritizing rendering compatibility

**Adopted in:** `5e086ec`. **Comparison baseline:** `8c75df0`.

Synthetic content included Korean and English prose, emphasis, lists, tables, and code. The **large** input was approximately **5.11 MB** (5,000 total messages, 2,500 initially visible). The **long-body** input was approximately **2.41 MB** (100 total messages, 50 initially visible, with long paragraphs, 200-line code blocks, and 40-row tables). The investigation compared **64 operations** before and after across four inputs, four themes, and four operations, then repeated Terminal large/long comparisons three times per version.

| Candidate | Observed result and decision |
| --- | --- |
| Full virtualization or deferred message-body creation | Removing offscreen bodies in an isolated DOM reproduction reduced the text available to Select All. This was **not** a complete virtual-list performance implementation. Not adopted without a design preserving full selection, accessibility, and focus. |
| `contain: layout style` | Large initial display about 2,989 ms; redisplay about 2,226 ms. No substantial improvement; rejected. |
| `content-visibility: auto` on message bodies only | Large initial display 1,172 ms; redisplay 461 ms; rapid-sweep p95 66.8 ms. Not adopted. |
| `content-visibility: auto` on whole messages, with `auto 600px` intrinsic sizing | Large initial display 650 ms; redisplay 202 ms, but violated selection/position requirements; rejected. |
| Remove redundant `span` wrappers for ordinary text tokens | Preserved semantic elements, text, and selection while reducing HTML element count; adopted. |

The `content-visibility` candidate timings above came from **single-run Terminal supporting experiments**. The acceptance criterion permitted an estimated scrollbar extent but required keeping the current reading position stable. In an actual EXE build of the `content-visibility` candidate, Select All displaced the same visible message by approximately **216,829 px** in Markdown and **135,954 px** in DM/DM Dark. In a separate CSS-only experiment, the Bottom action stopped approximately **76,815–106,648 px** short on long-body content. Both the fast candidate and experimental scroll corrections were removed from the product.

The adopted change creates DOM Text nodes directly for ordinary `text` tokens in `message-dom.ts`, without surrounding `span` elements, and applies whitespace preservation to appropriate semantic parents and table cells in `transcript.css`. Paragraphs, emphasis, lists, tables, code, and validated links retain their semantic elements.

| Terminal, median of three runs | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Large initial display | 3,092.9 ms | 2,831.3 ms | 8.5% |
| Large YOU-message redisplay | 2,305.0 ms | 2,186.1 ms | 5.2% |
| Long-body initial display | 790.8 ms | 770.2 ms | 2.6% |
| Long-body YOU-message redisplay | 322.1 ms | 308.7 ms | 4.2% |

For the large case, HTML elements fell from **107,942 to 77,942** in Terminal, **110,442 to 80,442** in Markdown, and **110,443 to 80,443** in DM/DM Dark: **30,000 fewer elements**, or about **27–28%**. **All message bodies remain in the DOM, so DOM cost scales with rendered content.** A single-run Markdown comparison was slightly slower after the change (initial **2,983.8 → 3,050.4 ms**, redisplay **2,184.8 → 2,245.6 ms**). Timing gains varied by input and theme.

Across the same 64-operation workload, renderer cumulative CPU time changed from **49.27 to 47.41 seconds** and concurrent process-group Private Bytes peak from **2,349.6 to 2,342.0 MiB**. The roughly **0.3%** memory difference was considered negligible. End-of-run heap values of approximately **15–17 MiB** varied with garbage collection. Long-term leak behavior remained unmeasured. A 60-frame document sweep remained around **16.8 ms p95** in most cases; smoother sustained scrolling remained unconfirmed.

Baseline and final EXE comparisons across large/long inputs and four themes matched for complete text, selected-text hashes, all message geometries, `scrollHeight`, and message counts (**8/8** combinations). In the final EXE, reading-position displacement after wheel input and Ctrl+A was **0 px** across all four themes; the final offscreen message remained selectable. Top/Bottom, Ctrl+Home/End, table focus, Collection, and Refresh were checked. Some Capture/Copy checks used a clipboard stub. The 1100×720 check used viewport emulation. Accessibility checks covered AX-tree structure; screen-reader usability remained untested.

Final verification: **65 unit**, **21 browser**, **156 backend**, and **10 Tauri** tests passed; two private-local optional checks were not run; static analysis reported no errors or warnings; production frontend and EXE builds succeeded. The first run exposed a test that assumed the old empty-text `span` shape. It was updated to assert empty Text-node preservation, and the full suite then passed.

## 9. Retained decisions and open limitations

- Retain streaming for plain/compressed JSONL, owned DTOs and `Arc`, shared filtered block references, Collection text snapshots, `WeakMap` caches, and attachment cleanup. Memory numbers alone do not justify changing data meaning or reducing accessibility.
- Keep the benefits distinct: **9-B-1** improves native window responsiveness; **9-B-2** reduces identity recomputation and preserves existing message DOM; **9-C** removes unnecessary HTML elements without changing content semantics.
- Redisplaying many previously hidden message bodies still takes about **2.2 seconds** in the measured large case. Further virtualization work needs a design and tests covering full text selection, accessibility, focus, and stable reading anchors.
- IPC duplication, unusually long JSONL lines, Refresh AST recomputation, Navigator activity scanning over very large session sets, and extreme Collection inline-code segmentation remain **measurement candidates**. Measure their impact before selecting further changes.
- The product uses independent Text/Code selectors for fonts installed on Windows. No candidate font is bundled; Default preserves existing rules. Collection prose is not indiscriminately classified as code. Previous font-comparison artifacts were removed and their missing measurements are not reconstructed.
- The experimental 8-B usage-visualization feature was rejected.
- Low-end Windows laptops, 4/8 GiB RAM configurations, integrated GPUs, and thermal/power-limited systems remain **untested**. Keep structural expectations separate from measurements, and quantify their impact with device-specific tests.

## 10. Rebuilding after local cleanup

Build outputs, project-local dependencies, and measurement artifacts are reproducible from the repository and toolchains. After a fresh checkout or cleanup, run `npm ci` in `frontend/`, then follow the [full verification procedure](test-matrix.md#full-verification). Removing local Rust `target` directories causes a full rebuild on the next run.

Run current verification for each newly compiled build. The cleanup preserved source, regression tests, configuration, lockfiles, Git history, and personal session data outside version control. It used existing evidence to document and remove local artifacts. Globally installed toolchains and shared dependency caches were outside the cleanup scope.

## 11. Session search: snapshot titles before YOU-message parsing

**Measured:** November 5, 2026. **Baseline:** `994bb23`. **Candidate:** the
working-tree title-first change in `backend/src/session/search.rs`.

The search checks the immutable Navigator title with the existing trimmed,
lowercase literal query. A matching title adds the session once and skips
source resolution, inspection, decompression, and transcript parsing. A title
miss follows the existing parser-grounded YOU-message path. Traversal stays in
snapshot order; progress still counts every visited session. File actions
continue to revalidate their source independently. A matching title can return
a session whose file became unavailable after the snapshot; that skipped file
does not contribute to the search's unreadable count.

### Method

The opt-in harness is
[`backend/tests/session_search_performance.rs`](../backend/tests/session_search_performance.rs).
It uses only generated synthetic sessions under ignored `backend/target/`.
Measurements ran on Windows with an AMD Ryzen 7 7735HS and Rust 1.98.0 in release
mode. Each workload has 160 sessions: 80 plain JSONL and 80 Zstandard-compressed
JSONL, with alternating YOU and assistant messages. The two sizes contain:

| Messages per session | Uncompressed JSONL bytes | Stored bytes |
| --- | ---: | ---: |
| 64 | 4,394,720 | 2,217,940 |
| 512 | 35,396,320 | 17,720,411 |

Every session has a matching YOU message near its end for the `needle` query.
Titles are overridden in the in-memory snapshot to give 0%, 50%, or 100% title
matches, preserving the same result set and order before and after. The 50%
case skips 40 plain and 40 compressed files. The `absent` query matches neither
titles nor messages. Titles contain English, Korean, and literal punctuation.

Timing covers the public `search_snapshot` call, including snapshot/result
cloning, source validation, parsing, and progress callbacks. Fixture creation,
snapshot collection, and result assertions are outside the timed interval.
Each condition has three warmups and 21 recorded searches, with exact result
membership/order, scanned count, and unreadable count checked on every run.
These are warm-cache measurements.

The baseline executable was preserved before modifying the search predicate.
After compilation and functional tests finished, the executables ran
sequentially in **baseline → candidate → candidate → baseline** order. No
project builds or functional tests ran during these four measurement blocks.
An earlier exploratory baseline overlapped compilation/tests and is excluded
from the tables. Other machine activity and filesystem-cache state were not
controlled.

### Results

All values below are median milliseconds per 160-session search. Each arrow
shows baseline → candidate; the second pair was executed in reverse order.

| Messages/session | Title matches | Body query | First pair, ms | Reverse pair, ms |
| --- | ---: | --- | ---: | ---: |
| 64 | 0% | All sessions | 267.805 → 257.877 | 260.201 → 259.543 |
| 64 | 50% | All sessions | 264.432 → 127.086 | 267.811 → 132.540 |
| 64 | 100% | All sessions | 245.957 → 0.103 | 275.400 → 0.101 |
| 64 | 0% | No sessions | 253.914 → 257.325 | 339.428 → 261.668 |
| 512 | 0% | All sessions | 426.733 → 445.641 | 491.552 → 424.553 |
| 512 | 50% | All sessions | 409.528 → 235.125 | 648.050 → 208.659 |
| 512 | 100% | All sessions | 440.748 → 0.186 | 477.378 → 0.171 |
| 512 | 0% | No sessions | 432.276 → 421.932 | 449.665 → 409.298 |

At 50% title matches, elapsed time decreased by **50.5–51.9%** for 64 messages
and **42.6–67.8%** for 512 messages across the two orders. At 100%, the decrease
was about **99.96%**, with all JSONL work bypassed.

### Additional cost when no titles match

The complete-search 0%-title-match differences ranged from **−22.91% to
+4.43%** across sizes, body-match conditions, and run orders. For example, the
512-message/all-body-match case changed by **+18.908 ms (+4.43%)** in the first
pair and **−66.998 ms (−13.63%)** in the reverse pair. These observations do not
resolve the small added title-check cost from run-to-run variation.

A separate `title_miss_check_cost` microbenchmark isolates the added lowercase
and substring checks over the same 160 nonmatching titles. It alternates
checked/control loop order, uses `black_box` to retain the work, and subtracts
the control loop time. Each of 21 samples repeats the 160-title sweep 10,000
times. The additional cost per sweep was:

| Median | Minimum | Maximum |
| ---: | ---: | ---: |
| 0.04054 ms | 0.03831 ms | 0.05410 ms |

This measures title comparison alone. Its median is about **0.01–0.02%** of
the first-pair baseline search times; that ratio describes the scale of the
isolated work, rather than a measured full-search regression. The title scan
cost grows with title count and length. Cold storage, real-log distributions,
Navigator reload, IPC delivery, and native window timing remain unmeasured.

### Reproduction and verification

Run the unchanged harness against the baseline and candidate search
implementations, preserving each release test executable before rebuilding.
Set a distinct output label for each measurement block and run the executables
in the order above. The Cargo invocation for a single block is:

```powershell
$env:OBSERVATORY_SEARCH_BENCH_LABEL = 'candidate-clean'
cargo test --manifest-path backend/Cargo.toml --release --test session_search_performance compare_snapshot_search -- --ignored --exact --nocapture
```

Run the supporting title-only check separately:

```text
cargo test --manifest-path backend/Cargo.toml --release --test session_search_performance title_miss_check_cost -- --ignored --exact --nocapture
```

Raw per-search samples are written locally to
`backend/target/search-performance/{label}.json`; this run used `baseline-clean`,
`candidate-clean`, `candidate-reverse`, and `baseline-reverse`. The supporting
samples are in `title-miss-check.json`. These generated artifacts are ignored
by Git and can be regenerated with the harness.

Verification for this change:

- **Passed:** backend tests, 166 total (133 unit, 10 compressed-session, and 23
  Navigator tests). The new cases cover title-only/body-only/both/no matches,
  plain/compressed sources, Unicode lowercase expansion, literal punctuation,
  trimming, cross-page order and uniqueness, hierarchy membership, progress,
  cancellation, restoration, skipped source I/O, unreadable fallback, and
  independent file-action revalidation.
- **Passed:** frontend unit tests, 76 total, including existing stale-search,
  Reload, paging, mode, progress/status, and empty-query behavior.
- **Passed:** release performance-harness compilation and all four full-search
  measurement blocks plus the title-only microbenchmark.
- **Not run:** two existing opt-in private-local audits; this task uses synthetic
  data. The two performance tests are opt-in in the ordinary backend suite and
  were executed separately as described above.
- **Not run:** native desktop smoke and application build. This backend predicate
  change was verified through the Navigator service and frontend state tests;
  native IPC/window interaction remains unverified.

## 12. Session Navigator: initial snapshot loading

**Measured:** November 5, 2026. **Baseline:** `f98b246`. **Candidate:** the
working-tree removal of activity emphasis and consolidation of metadata inspection.

### Observed work and adopted change

Previously, each ordinary session was opened for identity inspection, then
opened again for `scan_conversation_activity`. The second pass decoded the
complete JSONL stream, extracted conversation candidates, classified transport
content, and tracked replay timestamps. It also extracted creation timestamps
from the first `session_meta`. Latest activity supplied only title emphasis;
sorting already used original creation time. The frontend updated emphasis
with a one-minute timer.

Identity inspection now extracts payload and envelope creation timestamps from
the same first metadata record and stops there. The Navigator uses the existing
priority: valid database creation time, metadata payload time, envelope time,
storage-folder date, then unavailable. Timestamp aliases, timezone conversion,
first-record selection, and invalid-date fallback are covered by regression
tests. With no metadata record, inspection still reads to EOF.

The activity scanner, its replay map, activity DTO fields, emphasis function,
and timer were removed. Titles have uniform weight. Directory discovery,
canonicalization/link checks, archive/Guardian exclusion, physical-path and
thread-ID deduplication, preferred source selection, creation sorting, paging,
hierarchy, selection, search, and file-action validation retain their existing
paths. In particular, duplicate identities still need inspection before they
can be resolved; their existing deterministic ranking remains unchanged.

The list reads enough of a source to inspect metadata, including reader and
decompression buffering. Complete conversation decoding and validation happen
when that source is opened for transcript loading or searched by body. Damage
only detectable in an unread compressed tail can therefore be reported at that
later operation. Navigator loading does not perform a separate whole-file
integrity check.

### Measurement method

The opt-in harness is
[`backend/tests/navigator_loading_performance.rs`](../backend/tests/navigator_loading_performance.rs).
It creates synthetic sessions inside ignored `backend/target/`, alternating
plain JSONL and Zstandard files. Each file starts with metadata and contains
alternating user/assistant messages with repetitive English/Korean text.
Database-present cases include names and creation times; database-absent cases
exercise metadata fallback. Missing optional index diagnostics remain part of
each snapshot.

Timing covers `collect_snapshot`: directory traversal, optional metadata reads,
source resolution, inspection, deduplication, ordering, and diagnostics. Fixture
creation, database writes, assertions, snapshot cloning, and first-page
installation are outside the interval. This measures initial inventory work;
WebView startup, IPC delivery, and first paint are separate boundaries.

Each condition uses three warmups and 21 measured snapshots per executable per
block. Membership, creation order, the first page, and unreadable counts are
asserted on every iteration. Result projections preserve all item fields except
process-specific paths and the intentionally removed activity fields; those
projections and diagnostics are compared across versions. Raw timings and
projections are retained locally under `backend/target/navigator-performance/`.

The same release harness was compiled against both implementations and each
executable was preserved before the next rebuild. Measurement blocks run in
baseline → candidate → candidate → baseline order after builds and functional
tests finish. These are warm-cache synthetic measurements on Windows, AMD
Ryzen 7 7735HS, Rust 1.98.0. Other machine activity is uncontrolled. Cold-cache
storage, real-log distributions, sessions with late/missing metadata at scale,
and native startup-to-first-paint timing require separate measurements.

### Results

Input sizes include JSONL metadata and message records. Stored bytes include
both plain and compressed files, excluding the optional SQLite database.

| Sessions | Messages/session | Logical bytes | Stored bytes |
| ---: | ---: | ---: | ---: |
| 160 | 64 | 5,261,920 | 2,648,864 |
| 160 | 512 | 41,926,240 | 20,981,984 |
| 640 | 64 | 21,047,680 | 10,595,581 |

Median milliseconds per complete snapshot follow. Each arrow shows baseline
→ candidate; the reverse pair was executed candidate first. Each cell is based
on 21 observations, giving 42 measured snapshots per version and condition.

| Sessions × messages | Creation source | First pair, ms | Reverse pair, ms | Time reduction |
| --- | --- | ---: | ---: | ---: |
| 160 × 64 | Metadata | 197.009 → 137.662 | 196.184 → 144.547 | 26.3–30.1% |
| 160 × 512 | Metadata | 305.962 → 143.872 | 306.841 → 142.349 | 53.0–53.6% |
| 160 × 512 | Database | 307.936 → 164.666 | 311.638 → 162.375 | 46.5–47.9% |
| 640 × 64 | Database | 764.645 → 553.728 | 776.666 → 556.596 | 27.6–28.3% |

Both orders improved in all four conditions. Increasing body size from 64 to
512 messages raised the metadata-fallback baseline from about 197 to 306 ms;
the candidate remained around 138–145 ms. This agrees with the observed removal
of conversation-body processing. At 640 sessions, the remaining filesystem and
inventory work still takes about 554–557 ms in these conditions.

All four result projections and diagnostics matched across all four blocks.
The comparison includes full ordered membership, IDs, titles and title sources,
creation times and sources, storage dates, classification, and thread source.
Only the retired activity fields and process-specific absolute paths are
excluded. This comparison uses controlled valid files; unread compressed-tail
integrity has the later-validation boundary described above.

### Reproduction and verification

Run the unchanged harness against baseline `f98b246` and the candidate,
preserving the release test executables before rebuilding. Execute the four
blocks sequentially in the order above, with no project tests/builds running
concurrently. A single block can be invoked with:

```powershell
$env:OBSERVATORY_LOADING_BENCH_LABEL = 'candidate-first'
cargo test --manifest-path backend/Cargo.toml --release --test navigator_loading_performance initial_loading -- --ignored --exact --nocapture
```

This run's raw outputs are `baseline-first.json`, `candidate-first.json`,
`candidate-reverse.json`, and `baseline-reverse.json` under
`backend/target/navigator-performance/`. They include all timing samples and
normalized result projections. Generated fixtures and WebView smoke-test
profiles stay in this ignored directory.

Verification for this change:

- **Passed:** full `verify.ps1`, including 75 frontend unit tests, 25 real-browser
  tests, 166 backend tests (135 unit, 10 compressed-session, 21 Navigator), and
  10 Tauri bridge tests.
- **Passed:** Svelte/TypeScript checks with zero errors and warnings, production
  frontend build, and Tauri release compilation without bundling.
- **Passed:** release benchmark compilation, all four measurement blocks, and
  cross-version projection/diagnostic equality in every condition.
- **Passed:** actual release EXE smoke test with 25 generated plain JSONL
  sessions and an isolated WebView profile inside the repository. Initial Flat
  loading, descending creation order, selection/transcript loading, Hierarchical
  transition and selection, Reload retention, return to Flat, additional-page
  loading, and selecting the final session were observed. The test app was
  closed afterward; the existing portable app was left running.
- **Passed:** formatting and `git diff --check`.
- **Not run:** two existing opt-in private-log audits, cold-cache benchmarks,
  and native startup/paint latency measurements. The loading benchmark was run
  explicitly; the two older search benchmarks were not rerun because search
  matching was unchanged and its regression tests passed.

The first integrated attempt could not open the browser diagnostic port in the
sandbox. Running with permission to launch the local browser resolved it. A new
compressed-parity assertion initially overlooked the existing `.zst` filename
fallback title; the assertion was corrected to verify that behavior explicitly.
The complete automated suite then passed. Compiler hard-link-cache fallback
warnings and a Windows linker informational warning did not prevent successful
tests or release compilation.
