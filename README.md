# flow

A local-first desktop app for catching thoughts the moment you have them and sorting them
out later. Press a hotkey from anywhere, type `email Prof Okafor about extension, due fri`,
hit Enter. flow saves exactly what you typed at once, then works out a title, a domain
(school, career, personal, other) and a due date in the background.

No account, no telemetry. Notes live in a SQLite file on your machine. The only network
calls are to the language model you choose (none at all with Apple's on-device model) and
a quiet check for new versions on GitHub.

Status: early development, macOS first. See [SPEC.md](SPEC.md) for the plan and
milestones.

## Features

- **Quick capture.** `Cmd+Shift+Space` (macOS) or `Ctrl+Shift+Space` opens a small glass
  bar over any app. Enter saves and hides it; Escape discards it, and clicking away keeps your draft. The
  shortcut can be changed in Settings.
- **Sorted for you.** Dates come from [chrono-node](https://github.com/wanasit/chrono), so
  they are always computed the same way in your time zone ("fri" is Friday at 9:00, "fri
  3:30" is that exact time). A language model writes the title and picks the domain.
  If sorting fails, the note stays as you typed it, never lost.
- **Pick your model.** Apple's on-device model is the default on a Mac with Apple
  Intelligence: nothing leaves the Mac. Without it, flow uses Ollama if it's running.
  Settings can switch to any OpenAI-compatible endpoint (Ollama, LM Studio, OpenRouter,
  OpenAI) or to Claude. API keys are kept in the system keychain.
- **The main window.** Open notes grouped by domain, with search (`⌘F`) and quick filters
  for Overdue, Today, This week, High urgency and Unsorted. Select a note to set its date,
  time, domain, urgency (Low, Medium, High), repeat or snooze; edit its title in place.
  A field at the bottom adds notes too.
- **Done and the Archive.** Ticking a note moves it to the Archive after a few seconds.
  Archived notes can be searched, restored or deleted, and are deleted for good after 30
  days.
- **Undo.** Restores, deletes and edits show an Undo button for a few seconds, and `⌘Z`
  takes back recent actions, ticks included.
- **Repeating notes.** "take out trash every monday", "water plants weekly" or "standup on
  weekdays" repeat on their own (or set Repeat by hand: daily, weekdays, weekly, monthly,
  yearly). Ticking one archives it and adds the next.
- **Crop-out window.** A small window that floats over every app and Space (full-screen
  ones included), showing the five most relevant notes by deadline and urgency. Tick
  them off or snooze them from there.
- **Reminders.** A notification when a note with a due date comes due, shown as a banner
  even while flow is in front. Clicking it opens the note. Banners offer Snooze 10 min,
  Snooze 1 hour and Tomorrow morning.
- **Daily digest.** One morning notification (8:00 by default) with what's overdue and due
  today, only on days that have any. Change the time or turn it off in Settings.
- **Your notes stay yours.** Settings exports every note to Downloads as JSON or CSV, and
  imports from an export or backup (adding notes, never changing ones you have). A JSON
  backup is made when flow opens, once a day, and the last 7 are kept.
- **Launch at login**, in the background: menu bar icon and shortcut only.

## Development

Prerequisites: Node 20.19+, Rust (stable), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS (on macOS:
Xcode or the Command Line Tools, which also build flow's Swift code).

```sh
npm install
npm run tauri dev   # run the app
npm run check       # format, lint, typecheck, tests (TS + Rust)
```

Notes are stored in `flow.db` and settings in `settings.json` in the app's config folder
(`~/Library/Application Support/com.lavatoken.flow/` on macOS), with backups in its
`backups/` folder.

`tauri dev` doesn't run as a bundled `.app`, so on macOS its notifications come from
Terminal and have no snooze buttons. Build the app to try the real banners and the digest:

```sh
npm run tauri build
```

Apple's on-device model needs macOS 26 with Apple Intelligence turned on.

## Trying the parser

`npm run parse` runs the note parser against Claude or any OpenAI-compatible endpoint
(Ollama, LM Studio, OpenRouter, OpenAI). Copy `.env.example` to `.env.local` and pick a
provider. For Claude, set `FLOW_LLM_PROVIDER=anthropic` and sign in with `ant auth login`
(or set `ANTHROPIC_API_KEY`). Then:

```sh
npm run parse -- "email Prof Okafor about extension, due fri"
```

`npm run eval` scores the parser on the labelled notes in `evals/notes.jsonl` with the
same provider settings.

## AI Disclosure

- Built in coordination with Claude Code

## License

MIT
