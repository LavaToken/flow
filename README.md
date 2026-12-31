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
a quiet check for new versions on GitHub, which downloads an update when there is one and
uses it the next time flow opens.

Status: early development, macOS first. See [SPEC.md](SPEC.md) for the plan and
milestones, and [Limitations](#limitations) for what it doesn't do yet.

## Quickstart (macOS)

1. Get flow: [install it](#install-on-a-mac) from the
   [Releases page](https://github.com/LavaToken/flow/releases), or
   [build it from source](#development).
2. Give it a model to sort notes with:
   - **macOS 26 with Apple Intelligence on:** nothing to do. Notes are sorted on your Mac.
   - **Otherwise:** install [Ollama](https://ollama.com), run `ollama pull llama3.2`, and
     keep Ollama running. flow looks for it when it starts and each time you save a note.
   - **Or** open Settings and choose any OpenAI-compatible endpoint (LM Studio, OpenRouter,
     OpenAI) or Claude. API keys are kept in the macOS keychain.
3. Press `Cmd+Shift+Space` anywhere, type `call mom tomorrow 3pm`, and press Enter.

Without a model, notes are still saved and their dates, repeats and reminders still work.
They stay under Unsorted, with the text you typed as the title, until one is available.

## Install on a Mac

1. On the [Releases page](https://github.com/LavaToken/flow/releases), download the `.dmg`
   for your Mac: `aarch64` for Apple silicon (M1 or later), `x64` for Intel.
2. Open the `.dmg` and drag flow to Applications.
3. Open flow. macOS will block it the first time, because flow isn't notarized by Apple
   (that needs a $99/year Apple Developer account, which I'm not paying for yet while flow
   is a free side project). Close the warning without moving flow to the Trash.
4. Open System Settings › Privacy & Security, scroll down to Security and click
   **Open Anyway** next to the message about flow. The button is there for about an hour
   after you try to open the app.
5. Confirm, and enter your Mac password if asked. After that flow opens normally.

On macOS 15 and later, Control-clicking the app and choosing Open no longer gets past this
warning. Apple explains the steps in
[Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/mh40616/mac).

Not notarized means Apple hasn't checked the app for malware, so only do this with a copy
from this repository's Releases page. If you'd rather not, build it from source.

### Uninstall

1. In Settings, turn off **Open flow at login** and click Save, then quit flow from its menu bar icon.
2. Drag flow from Applications to the Trash.
3. To delete your notes, settings and backups too, delete the folder
   `~/Library/Application Support/com.lavatoken.flow`. Export first if you want to keep them.
4. If you saved an API key, delete flow's entry in Keychain Access.

### Going back to an older version

A newer flow updates its database, and an older one won't open it. To go back, use a backup
made in Settings › Your notes:

1. Quit flow, and move `flow.db` (with `flow.db-wal` and `flow.db-shm`, if they are there)
   out of `~/Library/Application Support/com.lavatoken.flow`.
2. Open the older version and import the backup in Settings.

## Features

- **Quick capture.** `Cmd+Shift+Space` (macOS) or `Ctrl+Shift+Space` opens a small glass
  bar over any app. The date it understands shows as you type. Enter saves and hides it;
  Escape or clicking away hides it and keeps your draft. If macOS or
  another app already uses the shortcut, pick a different one in Settings.
- **Sorted for you.** Dates come from [chrono-node](https://github.com/wanasit/chrono), so
  they are always computed the same way in your time zone ("fri" is Friday at 9:00, "fri
  3:30" is that exact time, "tonight" and "Friday evening" are 8 PM). A language model writes the title and picks the domain.
  If sorting fails, the note stays as you typed it, and its details say why and let you try
  again.
- **Pick your model.** Apple's on-device model is the default on a Mac with Apple
  Intelligence: nothing leaves the Mac. Without it, flow uses Ollama if it's running.
  Settings can switch to any OpenAI-compatible endpoint (Ollama, LM Studio, OpenRouter,
  OpenAI) or to Claude. API keys are kept in the system keychain.
- **The main window.** Open notes grouped by domain, with search (`⌘F`) and quick filters
  for Overdue, Today, This week, High urgency and Unsorted. Select a note to set its date,
  time, domain, urgency (Low, Medium, High), repeat or snooze; edit its title in place.
  A field at the bottom adds notes too.
- **Notes pages (threads).** Every note can have a page of its own for an agenda, questions or a
  checklist. Hover over a note and click the page icon, or select it and press `t`. Type `- ` for a
  bullet, `[] ` for a checkbox and `# ` for a heading. New notes pages start from a simple
  template when the note looks like a meeting, interview, exam or trip.
  - A checkbox with a date in it ("send deck Friday") also becomes a reminder, and ticking
    either one ticks the other.
  - Type `for Sam meeting: ask about budget` in the capture bar to add a line to that
    note's page. If it doesn't match exactly one open note, it's saved as a new note.
  - After a meeting or interview with a set time, flow offers to add notes.
  - Search looks inside notes pages, and the mini window can show them and tick their
    checkboxes.
- **Done and the Archive.** Ticking a note moves it to the Archive after a few seconds.
  Archived notes can be searched, restored or deleted, and are deleted for good after 30
  days.
- **Delete.** The trash icon on a note deletes it, and its notes page, without ticking it first or
  sending it to the Archive. flow asks before it does; "Don't remind me again" turns that
  off (Settings › Notes turns it back on).
- **Undo.** Restores, deletes and edits show an Undo button for a few seconds, and `⌘Z`
  takes back recent actions, ticks included.
- **Repeating notes.** "take out trash every monday", "water plants weekly" or "standup on
  weekdays" repeat on their own (or set Repeat by hand: daily, weekdays, weekly, monthly,
  yearly). They remind you from the first day. Ticking one archives it and adds the next.
- **Mini window.** A small window that floats over every app and Space (full-screen
  ones included), showing the five most relevant notes by deadline and urgency. Tick
  them off or snooze them from there.
- **Reminders.** A notification when a note with a due date comes due, shown as a banner
  even while flow is in front. Clicking it opens the note. Banners offer Done, Snooze
  10 min, Snooze 1 hour and Tomorrow morning. One missed while the Mac was asleep, or flow
  was closed, comes when it's back, up to a day late.
- **Early reminders.** Type "email Maya next tuesday at 9am, remind me 30 minutes before"
  or "turn in homework tomorrow 9am, remind me at 7am", or set Reminder in a note's
  details (from 10 minutes to a day before). The note keeps its due time.
- **Daily digest.** One morning notification (8:00 by default) with what's overdue and due
  today, only on days that have any. Change the time or turn it off in Settings.
- **Your notes stay yours.** Settings exports every note to Downloads as JSON or CSV, and
  imports from an export or backup (adding notes, never changing ones you have). A JSON
  backup is made when flow opens, once a day, and the last 7 are kept. Notes pages are in the
  JSON files, not in CSV.
- **Launch at login**, in the background: menu bar icon and shortcut only. It's on by
  default; turn it off in Settings › Startup.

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
Terminal and have no buttons. Build the app to try the real banners and the digest:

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

- macOS only for now. There are no Windows or Linux downloads yet, and flow hasn't been
  tested on either.
- Apple's on-device model needs macOS 26 with Apple Intelligence. Without it you need
  Ollama running, or an API key for a hosted model.
- Reminders fire only on the Mac where flow runs. There's no sync and no phone app.
- Domains are fixed: school, career, personal, other.
- A note with a day but no time ("fri") reminds you at 9:00 that day.
- Real notification banners (with Done and snooze buttons) need a bundled build; under
  `tauri dev` they come from Terminal.
- The Mac app isn't notarized by Apple, so macOS blocks it the first time you open it. See
  [Install on a Mac](#install-on-a-mac).

## AI Disclosure

- Built in coordination with Claude Code

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
