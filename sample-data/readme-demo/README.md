# README screenshot demo

These records describe a fictional reading-list project. They were written for
the README screenshots and contain invented messages, session IDs, and titles.
Dates are fixed for a consistent presentation.

`reading-list-01.jsonl` contains the conversation shown in the screenshots.
The other seven JSONL files provide short companion sessions.
`session_index.jsonl` supplies the fictional Navigator titles.

The screenshots render the v2.1.0 Svelte frontend, including its search controls, in an isolated browser
profile. A documentation-only command adapter supplies the demo records and
the fictional display root `C:/Demo/ReadingList/sessions`; it does not read the
developer's Codex home. The images capture only the app viewport at 1600 × 1000,
with two messages selected in Collection and timestamps displayed in UTC.

To browse these records in the desktop app, use a separate demo `CODEX_HOME`:
place the eight conversation files in its `sessions/` directory and
`session_index.jsonl` at its root. Launch the app with that `CODEX_HOME` set.
The desktop app will display the actual location of that demo directory.
