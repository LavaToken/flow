# Contributing to flow

Thanks for taking a look. flow is small, so the setup is short.

## Set up

You need Node 20.19+, Rust (stable) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS. On macOS that
means Xcode or the Command Line Tools, which also build flow's Swift code.

```sh
npm install
npm run tauri dev   # run the app
npm run check       # format, lint, typecheck, tests (TS + Rust), same as CI
```

`npm run parse -- "your note"` runs the parser alone against a model you set in
`.env.local` (copy `.env.example`). `npm run eval` scores it on `evals/notes.jsonl`.

## Where things are

- `src/capture/`: the hotkey text box. It saves the raw text and nothing else.
- `src/enrichment/`: the background queue that sorts saved notes.
- `src/llm/`: the model interface. A provider implements `LlmProvider`
  (`src/llm/provider.ts`) and is wired up in `src/llm/config.ts`.
- `src/domain/`: dates, repeats, snoozing and ranking. No UI and no I/O.
- `src-tauri/`: the Rust shell (hotkey, windows, keychain, notifications) and the Swift
  bridges for Apple's model and notifications.
- [SPEC.md](SPEC.md): what flow is meant to do, and the rules it keeps.

## Rules worth knowing

- A note is saved before any model runs, and sorting never changes `raw_text`.
- Dates come from chrono-node, never from the model.
- No telemetry, and no new network calls without a setting the user turns on.

## Pull requests

Keep a pull request to one change, add or update tests with it, and make sure
`npm run check` passes. For anything bigger than a bug fix, open an issue first so we can
agree on the approach.

For a parsing bug, include the note text, your time zone and the provider you used.
