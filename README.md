# flow

Press a hotkey, type one line, press Enter. flow saves it instantly and turns it into a
reminder, using a model that runs on your Mac.

<!-- TODO: record docs/demo.gif (hotkey, typed note, sorted note) and uncomment:
<p align="center">
  <img src="docs/demo.gif" width="720"
       alt="Pressing Cmd+Shift+Space over a browser, typing 'email Prof Okafor about extension, due fri', and the note appearing in flow with a title, a School tag and Friday 9:00">
</p>
-->

flow is for people who lose a thought in the time it takes to open a reminders app, pick a
date and choose a list. Type `email Prof Okafor about extension, due fri` and the note is
saved exactly as you typed it before anything else happens. Then, in the background, a date
parser ([chrono-node](https://github.com/wanasit/chrono)) works out when it's due in your
time zone, and a language model writes a short title and picks a domain (school, career,
personal, other).

No account, no telemetry. Notes live in a SQLite file on your machine. The only network
calls are to the language model you choose (none at all with Apple's on-device model) and
a quiet check for new versions on GitHub.

Status: early development, macOS first. See [SPEC.md](SPEC.md) for the plan and
milestones, and [Limitations](#limitations) for what it doesn't do yet.

## Quickstart (macOS)

1. Build and run it: see [Development](#development) below (Node, Rust and Xcode's
   Command Line Tools, then `npm install` and `npm run tauri dev`).
2. Give it a model to sort notes with:
   - **macOS 26 with Apple Intelligence on:** nothing to do. Notes are sorted on your Mac.
   - **Otherwise:** install [Ollama](https://ollama.com), run `ollama pull llama3.2`, and
     keep Ollama running. flow looks for it when it starts.
   - **Or** open Settings and choose any OpenAI-compatible endpoint (LM Studio, OpenRouter,
     OpenAI) or Claude. API keys are kept in the macOS keychain.
3. Press `Cmd+Shift+Space` anywhere, type `call mom tomorrow 3pm`, and press Enter.

Without a model, notes are still saved; they wait unsorted until one is available.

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
- **Delete.** The trash icon on a note deletes it without ticking it first. flow asks before
  it does; "Don't remind me again" turns that off (Settings › Notes turns it back on).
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

## Limitations

- macOS only for now. The release workflow builds Windows and Linux versions, but they
  haven't been tested.
- Apple's on-device model needs macOS 26 with Apple Intelligence. Without it you need
  Ollama running, or an API key for a hosted model.
- Reminders fire only on the Mac where flow runs. There's no sync and no phone app.
- Domains are fixed: school, career, personal, other.
- A note with a day but no time ("fri") reminds you at 9:00 that day.
- Real notification banners (with snooze buttons) need a bundled build; under
  `tauri dev` they come from Terminal.
- No signed or notarized download yet, so for now you build it from source.

## AI Disclosure

- Built in coordination with Claude Code

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
