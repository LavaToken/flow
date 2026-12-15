// @vitest-environment node
import { describe, expect, it } from "vitest";
import { applyForm, formFromSettings, validateForm } from "./form";

describe("settings form", () => {
  it("reads defaults from empty settings", () => {
    expect(formFromSettings({})).toEqual({
      provider: "openai-compatible",
      base_url: "",
      model: "",
      hotkey: "CmdOrCtrl+Shift+Space",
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
      { provider: "anthropic", base_url: "", model: "", hotkey: "CmdOrCtrl+Shift+Space" },
    );
    expect(next).toEqual({ llm: { provider: "anthropic" } });
  });

  it("validates the OpenAI-compatible fields", () => {
    const form = { provider: "openai-compatible" as const, base_url: "", model: "", hotkey: "" };
    expect(validateForm(form)).toMatch(/model/);
    expect(validateForm({ ...form, model: "m", base_url: "localhost:11434" })).toMatch(/Base URL/);
    expect(validateForm({ ...form, model: "m", base_url: "http://localhost:11434/v1" })).toBeNull();
    expect(validateForm({ ...form, provider: "anthropic" })).toBeNull();
  });
});
