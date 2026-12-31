# flow — Specification

flow is an open-source, local-first desktop app for capturing thoughts in the moment
and sorting them out later.

## Product

1. A **global hotkey** opens a tiny text box from anywhere.
2. The user types a free-form note (e.g. `email Prof Okafor about extension, due fri`) and
   presses **Enter**. The note saves instantly and the box disappears.
3. A **background enrichment pass** extracts structured fields from the raw text.
4. An **expanded view** lists all notes grouped by domain.
5. **Local notifications** fire for items with due times, as banners: at the due time, or
   earlier when the note asks for it ("remind me 30 minutes before").
6. A **mini window** (crop-out) keeps the few most relevant notes on top of every app.
7. Notes can **repeat** (daily, weekdays, weekly, monthly, yearly) and be **snoozed**; a
   **daily digest** sums up what's overdue and due today.
8. Any note can have a **thread**: one page of headings, bullets and checkboxes behind it.
   A checkbox that names a date becomes a reminder of its own.
9. Notes stay the user's: **export** (JSON, CSV), daily **backups** and **import**, with no
   account.

## Stack

- **Tauri 2** (Rust shell) with a **TypeScript + React** frontend (Vite).
- **SQLite** via `tauri-plugin-sql`.
- Cross-platform: **macOS first**, then Windows and Linux.

## Data model

Table `notes` (see `src-tauri/migrations/`):

| Field               | Type                                                               | Notes                                     |
| ------------------- | ------------------------------------------------------------------ | ----------------------------------------- |
| `id`                | text (UUID)                                                        | Primary key                               |
| `raw_text`          | text                                                               | Exactly what the user typed, trimmed      |
| `title`             | text or null                                                       | Set by enrichment (LLM)                   |
| `domain`            | `school` \| `career` \| `personal` \| `other` or null              | Set by enrichment (LLM)                   |
| `due`               | ISO 8601 or null                                                   | Set by enrichment (chrono-node)           |
| `due_confidence`    | `exact` \| `fuzzy` \| `none`                                       | Defaults to `none`                        |
| `status`            | `open` \| `done`                                                   | Defaults to `open`                        |
| `enrichment_status` | `pending` \| `done` \| `failed`                                    | Defaults to `pending`                     |
| `created_at`        | ISO 8601 (UTC)                                                     | Set on insert                             |
| `done_at`           | ISO 8601 (UTC) or null                                             | When marked done (archived)               |
| `urgency`           | `1` (low) \| `2` (medium) \| `3` (high) or null                    | Set by the user only                      |
| `recurrence`        | `daily` \| `weekdays` \| `weekly` \| `monthly` \| `yearly` or null | Enrichment (fixed phrases) or user        |
| `snoozed_until`     | ISO 8601 (UTC) or null                                             | Reminder comes back then                  |
| `remind_before`     | minutes or null                                                    | Remind this long before `due`             |
| `reminded_at`       | ISO 8601 (UTC) or null                                             | When its last reminder went out           |
| `armed_at`          | ISO 8601 (UTC) or null                                             | When due or reminder was last set by hand |
| `recurrence_day`    | 1 to 31 or null                                                    | Day a monthly or yearly rule keeps        |
| `repeat_of`         | text (UUID) or null                                                | The ticked note this one repeats          |
| `edited`            | bits: 1 due, 2 repeat, 4 reminder                                  | Set by the user; enrichment skips them    |

Table `threads`, at most one per note, deleted with it:

| Field         | Type                   | Notes                                     |
| ------------- | ---------------------- | ----------------------------------------- |
| `note_id`     | text                   | Primary key, the note it belongs to       |
| `body`        | text                   | Markdown: headings, bullets, checkboxes   |
| `created_at`  | ISO 8601 (UTC)         | Set on insert                             |
| `updated_at`  | ISO 8601 (UTC)         | Set on every save                         |
| `prompted_at` | ISO 8601 (UTC) or null | When the "Add notes?" prompt was acted on |

## Principles

- **Save raw text first.** Enrichment is asynchronous and must never block capture or lose
  a note. If enrichment fails, the note stays with `enrichment_status = failed` and its raw
  text intact.
- **Pluggable LLM.** All model access goes through one interface:
  `parse_note(text, now, tz) -> ParsedNote` (`createParseNote` in `src/llm`). Three providers:
  Apple's on-device model (Foundation Models, the default on a Mac with Apple Intelligence),
  any OpenAI-compatible endpoint (Ollama, LM Studio, OpenRouter, OpenAI) and Claude through
  the official Anthropic SDK.
- **Deterministic dates.** Due dates are computed by chrono-node, not the LLM, using the
  caller's `now` and IANA time zone. A time in the note gives `exact`; a day alone gives
  `fuzzy` at 09:00 local (or later that day if 09:00 has passed); no date gives `none`.
  The LLM handles title and domain. Its only part in dates: when the note has a clock
  time with no am/pm, it answers `am`, `pm` or `none`, and chrono-node uses that to
  compute the instant. An explicit am/pm or 24-hour time always wins.
- **Local-first, no telemetry by default.** Notes live in a local SQLite file. Nothing
  leaves the machine except calls to the LLM endpoint the user configures, and a check
  for a new app version on the project's GitHub releases, which downloads it when there
  is one.

## Milestones

- [x] **M0 — Scaffold.** Tauri 2 + React + TS app, SQLite with the `notes` migration,
      lint/format/test tooling, CI.
- [x] **M1 — Capture.** Global hotkey (default `Cmd/Ctrl+Shift+Space`) toggles a small
      frameless, always-on-top, centered input window. Enter saves the note with
      `enrichment_status = pending`, clears the box, and hides the window. Escape hides
      without saving and keeps the draft. The window appears fast and focuses the input immediately.
- [x] **M2 — Parsing module (no UI).** `src/llm/`: `LlmProvider` interface and an
      OpenAI-compatible adapter (base URL, API key, model from config). `parse_note` asks for
      structured JSON (JSON schema), validates with zod, retries once on invalid output, and
      returns a failure result instead of throwing. chrono-node extracts `due` and
      `due_confidence` from the given `now` and `tz`; the LLM never does date math.
      `npm run parse -- "note"` for testing against a real endpoint.
- [x] **M3 — Enrichment queue.** Background worker that runs `parse_note` on `pending`
      notes, writes results (`done`) or marks `failed` without touching `raw_text`, retries
      provider errors with backoff, and resumes on restart.
- [x] **M4 — Expanded view.** List all notes grouped by domain (un-enriched notes in their
      own group), mark done / reopen, open from tray or dock. Each note's details set an
      urgency (Low / Medium / High). The crop-out button swaps the window for a small
      always-on-top one listing the five most relevant open notes (deadline + urgency,
      `src/domain/relevance.ts`). Search (⌘F) and quick filters (Overdue, Today, This
      week, High urgency, Unsorted), also in the Archive. Undo (toast and ⌘Z) for
      restores, Archive deletes (delayed 5 s instead of a confirm) and detail edits; ticks
      have no toast (the ticked note lingers, click again to reopen) but ⌘Z works.
      A trash icon deletes an open note without ticking it: it asks first (until "Don't
      remind me again"), then has the same 5 s undo.
      Repeating notes: ticking one archives it and adds the next (`src/domain/recurrence.ts`,
      steps counted from the due date in the user's zone; missed ones are skipped).
- [x] **M5 — Notifications.** Local notifications for open notes with a due time;
      rescheduled when notes change. On macOS they go through UserNotifications: flow asks
      for permission at the first reminder, banners show even while flow is in front, a
      click opens the note, and Settings shows the status with a link to System Settings.
      Snooze (10 min, 1 hour, tomorrow 9:00) from banner buttons, the details and the
      crop-out window; a snoozed note sinks in the ranking until it wakes. A daily digest
      (on at 08:00 by default, settings.json `digest`) fires only when something is overdue
      or due that day; the next one is scheduled after each fires (no polling).
- [ ] **M6 — Settings.** LLM endpoint, model and API key (stored in the OS keychain),
      configurable hotkey, launch at login. Your notes: export to Downloads (JSON keeps
      every field, CSV for spreadsheets), a JSON backup at launch (at most one a day, last 7
      kept, plus Back up now), and import from an export or backup that only adds notes.
- [ ] **M7 — Release.** Signed and notarized macOS builds, then Windows and Linux; app
      icon; auto-update.

## Future work

- **Calendar export (paused).** One-way export of notes with a due date to Apple Calendar
  (EventKit, permission prompt) and Google Calendar (OAuth with PKCE, token in the
  keychain), into a "flow" calendar. No flow account: each service signs in on its own.
  It would be the first network call besides the LLM endpoint and the update check, so
  it must be opt-in.

- **Relevance factors.** Ranking (`src/domain/relevance.ts`) is a sum of independent
  `RelevanceTerm`s: deadline pressure and the user's urgency today. New factors (an
  urgency suggested from words like "asap", per-domain weights, snoozing) are new
  terms, not a rewrite. Enrichment must never overwrite an urgency the user set.
