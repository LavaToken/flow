# flow

A local-first desktop quick-capture app. Press a hotkey, type a thought, hit Enter.
flow saves it instantly and (soon) sorts it for you.

Status: early development. See [SPEC.md](SPEC.md) for the plan and milestones.

## Development

Prerequisites: Node 20.19+, Rust (stable), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS
(on macOS: Xcode Command Line Tools).

```sh
npm install
npm run tauri dev   # run the app
npm run check       # format, lint, typecheck, tests (TS + Rust)
```

Press `Cmd+Shift+Space` (macOS) or `Ctrl+Shift+Space` (Windows/Linux) to open the capture
box. Notes are stored in `flow.db` in the app's config directory
(`~/Library/Application Support/com.lavatoken.flow/` on macOS).

## Trying the parser

`npm run parse` runs the note parser against Claude or any OpenAI-compatible endpoint
(Ollama, LM Studio, OpenRouter, OpenAI). Copy `.env.example` to `.env.local` and pick a
provider. For Claude, set `FLOW_LLM_PROVIDER=anthropic` and sign in with `ant auth login`
(or set `ANTHROPIC_API_KEY`). Then:

```sh
npm run parse -- "email Prof Lee about extension, due fri"
```

## License

MIT
