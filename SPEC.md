# flow — Specification

flow is an open-source, local-first desktop app for capturing thoughts in the moment
and sorting them out later.

## Product

1. A **global hotkey** opens a tiny text box from anywhere.
2. The user types a free-form note (e.g. `email Prof Lee about extension, due fri`) and
   presses **Enter**. The note saves instantly and the box disappears.
3. A **background enrichment pass** extracts structured fields from the raw text.
4. An **expanded view** lists all notes grouped by domain.
5. **Local notifications** fire for items with due times.

## Stack

- **Tauri 2** (Rust shell) with a **TypeScript + React** frontend (Vite).
- **SQLite** via `tauri-plugin-sql`.
- Cross-platform: **macOS first**, then Windows and Linux.

## Data model

Table `notes` (see `src-tauri/migrations/`):

| Field               | Type                                                  | Notes                                |
| ------------------- | ----------------------------------------------------- | ------------------------------------ |
| `id`                | text (UUID)                                           | Primary key                          |
| `raw_text`          | text                                                  | Exactly what the user typed, trimmed |
| `title`             | text or null                                          | Set by enrichment (LLM)              |
| `domain`            | `school` \| `career` \| `personal` \| `other` or null | Set by enrichment (LLM)              |
| `due`               | ISO 8601 or null                                      | Set by enrichment (chrono-node)      |
| `due_confidence`    | `exact` \| `fuzzy` \| `none`                          | Defaults to `none`                   |
| `status`            | `open` \| `done`                                      | Defaults to `open`                   |
| `enrichment_status` | `pending` \| `done` \| `failed`                       | Defaults to `pending`                |
| `created_at`        | ISO 8601 (UTC)                                        | Set on insert                        |

## Principles

- **Save raw text first.** Enrichment is asynchronous and must never block capture or lose
  a note. If enrichment fails, the note stays with `enrichment_status = failed` and its raw
  text intact.
- **Pluggable LLM.** All model access goes through one interface:
  `parse_note(text, now, tz) -> ParsedNote` (`NoteParser.parseNote` in TypeScript). Any
  OpenAI-compatible endpoint works: Ollama, LM Studio, OpenRouter, OpenAI.
- **Deterministic dates.** Due dates are parsed with chrono-node, not the LLM. The LLM
  handles title and domain only.
- **Local-first, no telemetry by default.** Notes live in a local SQLite file. Nothing
  leaves the machine except calls to the LLM endpoint the user configures.

## Milestones

- [x] **M0 — Scaffold.** Tauri 2 + React + TS app, SQLite with the `notes` migration,
      lint/format/test tooling, CI.
- [x] **M1 — Capture.** Global hotkey (default `Cmd/Ctrl+Shift+Space`) toggles a small
      frameless, always-on-top, centered input window. Enter saves the note with
      `enrichment_status = pending`, clears the box, and hides the window. Escape hides
      without saving. The window appears fast and focuses the input immediately.
- [ ] **M2 — Expanded view.** List all notes grouped by domain (un-enriched notes in their
      own group), mark done / reopen, open from tray or dock.
- [ ] **M3 — Date parsing.** chrono-node extracts `due` and `due_confidence` using the
      user's time zone.
- [ ] **M4 — LLM enrichment.** `NoteParser` interface with an OpenAI-compatible client;
      background queue that processes `pending` notes, retries with backoff, marks
      `failed` without touching `raw_text`, and resumes on restart.
- [ ] **M5 — Notifications.** Local notifications for open notes with a due time;
      rescheduled when notes change.
- [ ] **M6 — Settings.** LLM endpoint, model and API key (stored in the OS keychain),
      configurable hotkey, launch at login.
- [ ] **M7 — Release.** Signed and notarized macOS builds, then Windows and Linux; app
      icon; auto-update.
