// @vitest-environment node
import { describe, expect, it } from "vitest";
import { withHotkey, applyForm, formFromSettings, validateForm } from "./form";

describe("settings form", () => {
  it("reads defaults from empty settings", () => {
    expect(formFromSettings({})).toEqual({
      provider: "apple",
      base_url: "",
      model: "",
      hotkey: "CmdOrCtrl+Shift+Space",
      digest: { enabled: true, time: "08:00" },
      confirm_delete: true,
      launch_at_login: null,
    });
  });

  it("keeps fields the screen doesn't edit and drops empty ones", () => {
    const settings = {
      llm: {
        provider: "openai-compatible" as const,
        base_url: "http://localhost:11434/v1",
        model: "llama3.2",
        timeout_ms: 5000,
      },
    };
    expect(
      applyForm(settings, {
        ...formFromSettings(settings),
        provider: "anthropic",
        base_url: "",
        model: " claude-x ",
        hotkey: "Alt+Space",
      }),
    ).toEqual({
      llm: { provider: "anthropic", model: "claude-x", timeout_ms: 5000 },
      capture: { hotkey: "Alt+Space" },
    });
  });

  it("doesn't write the default hotkey", () => {
    const next = applyForm(
      { capture: { hotkey: "Alt+Space" } },
      { ...formFromSettings({}), provider: "anthropic" },
    );
    expect(next).toEqual({ llm: { provider: "anthropic" } });
  });

  it("writes only what changed, so other settings never pick a provider", () => {
    const form = formFromSettings({});
    expect(applyForm({}, form)).toEqual({});
    const digest = { enabled: false, time: "08:00" };
    expect(applyForm({}, { ...form, digest, confirm_delete: false })).toEqual({
      digest,
      notes: { confirm_delete: false },
    });
  });

  it("validates the OpenAI-compatible fields", () => {
    const form = { provider: "openai-compatible" as const, base_url: "", model: "", hotkey: "" };
    expect(validateForm(form)).toMatch(/model/);
    expect(validateForm({ ...form, model: "m", base_url: "localhost:11434" })).toMatch(/Base URL/);
    expect(validateForm({ ...form, model: "m", base_url: "http://localhost:11434/v1" })).toBeNull();
    expect(validateForm({ ...form, provider: "anthropic" })).toBeNull();
  });
});

describe("withHotkey", () => {
  it("writes a chosen shortcut, but not the default, so a new default reaches everyone else", () => {
    expect(withHotkey({}, "Alt+Space")).toEqual({ capture: { hotkey: "Alt+Space" } });
    expect(withHotkey({ capture: { hotkey: "Alt+Space" } }, "CmdOrCtrl+Shift+Space")).toEqual({});
  });
});
