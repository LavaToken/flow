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

## License

MIT
