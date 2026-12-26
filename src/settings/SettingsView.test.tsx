import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { LlmEnv } from "../enrichment/config";
import { MainWindow } from "../main-window/MainWindow";
import { SettingsView, type SettingsSnapshot } from "./SettingsView";

const SETTINGS = JSON.stringify({
  llm: {
    provider: "openai-compatible",
    base_url: "http://localhost:11434/v1",
    model: "llama3.2:latest",
    timeout_ms: 5000,
  },
});

function setup(...args: Parameters<typeof fakes>) {
  const result = fakes(...args);
  render(<SettingsView {...result.props} onShown={vi.fn(() => () => {})} />);
  return result;
}

function fakes(overrides: Partial<LlmEnv> = {}, snapshot: Partial<SettingsSnapshot> = {}) {
  let state: SettingsSnapshot = {
    llmEnv: { env: {}, dotenv: null, settings: SETTINGS, api_keys: {}, ...overrides },
    hotkey: "CmdOrCtrl+Shift+Space",
    launchAtLogin: false,
    ...snapshot,
  };
  const calls: string[] = [];
  const props = {
    load: vi.fn(async () => state),
    saveSettings: vi.fn(async (contents: string) => {
      calls.push("saveSettings");
      state = { ...state, llmEnv: { ...state.llmEnv, settings: contents } };
    }),
    setApiKey: vi.fn(async (provider: string, key: string) => {
      calls.push("setApiKey");
      state = {
        ...state,
        llmEnv: { ...state.llmEnv, api_keys: { ...state.llmEnv.api_keys, [provider]: key } },
      };
    }),
    deleteApiKey: vi.fn(async (provider: string) => {
      const api_keys = Object.fromEntries(
        Object.entries(state.llmEnv.api_keys).filter(([p]) => p !== provider),
      );
      state = { ...state, llmEnv: { ...state.llmEnv, api_keys } };
    }),
    setHotkey: vi.fn(async (accelerator: string) => {
      calls.push(`setHotkey ${accelerator}`);
      state = { ...state, hotkey: accelerator };
    }),
    suspendHotkey: vi.fn(async (suspended: boolean) => {
      calls.push(`suspend ${suspended}`);
    }),
    setLaunchAtLogin: vi.fn(async (enabled: boolean) => {
      state = { ...state, launchAtLogin: enabled };
    }),
    notifyChanged: vi.fn(),
  };
  return { props, calls, saved: () => JSON.parse(state.llmEnv.settings ?? "null") as unknown };
}

/** Opens the provider menu and picks the option whose label starts with `label`. */
async function pickProvider(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(await screen.findByRole("combobox", { name: "Provider" }));
  await user.click(screen.getByRole("option", { name: new RegExp(`^${label}`) }));
}

describe("SettingsView", () => {
  it("shows the saved settings", async () => {
    setup();
    expect(await screen.findByLabelText("Model")).toHaveValue("llama3.2:latest");
    expect(screen.getByLabelText("Base URL")).toHaveValue("http://localhost:11434/v1");
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveTextContent(
      "OpenAI-compatible",
    );
    expect(screen.getByText("Ctrl+Shift+Space")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("saves edited fields, keeps the rest, puts the key in the keychain and tells other windows", async () => {
    const user = userEvent.setup();
    const { props, saved } = setup();
    await pickProvider(user, "Anthropic");
    expect(screen.queryByLabelText("Base URL")).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText("Model"));
    await user.type(screen.getByLabelText("API key"), "sk-ant-secret");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(saved()).toEqual({
      llm: { provider: "anthropic", base_url: "http://localhost:11434/v1", timeout_ms: 5000 },
    });
    expect(props.setApiKey).toHaveBeenCalledWith("anthropic", "sk-ant-secret");
    expect(props.notifyChanged).toHaveBeenCalled();
    // The key never ends up in settings.json or on screen.
    expect(JSON.stringify(saved())).not.toContain("sk-ant-secret");
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(screen.getByText(/saved in the keychain/)).toBeInTheDocument();
  });

  it("removes a stored key", async () => {
    const user = userEvent.setup();
    const { props } = setup({ api_keys: { "openai-compatible": "sk-x" } });
    await user.click(await screen.findByRole("button", { name: "Remove it" }));
    expect(props.deleteApiKey).toHaveBeenCalledWith("openai-compatible");
    await waitFor(() =>
      expect(screen.queryByText(/saved in the keychain/)).not.toBeInTheDocument(),
    );
  });

  it("shows which fields .env.local and env vars override, never a key's value", async () => {
    setup({
      env: { FLOW_LLM_MODEL: "qwen3", FLOW_LLM_API_KEY: "sk-env-secret" },
      dotenv: "FLOW_LLM_BASE_URL=http://localhost:1234/v1\n",
    });
    expect(
      await screen.findByText(/FLOW_LLM_MODEL from an environment variable \(qwen3\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/FLOW_LLM_BASE_URL from .env.local \(http:\/\/localhost:1234\/v1\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/FLOW_LLM_API_KEY from an environment variable,/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("sk-env-secret");
  });

  it("records a new hotkey and registers it before saving", async () => {
    const user = userEvent.setup();
    const { calls, saved } = setup();
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    expect(screen.getByText(/Press the new shortcut/)).toBeInTheDocument();
    await user.keyboard("{Control>}{Alt>}n{/Alt}{/Control}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(calls).toEqual([
      "suspend true",
      "suspend false",
      "setHotkey CmdOrCtrl+Alt+KeyN",
      "saveSettings",
    ]);
    expect(saved()).toMatchObject({ capture: { hotkey: "CmdOrCtrl+Alt+KeyN" } });
  });

  it("keeps the old hotkey and saves nothing when the new one can't be registered", async () => {
    const user = userEvent.setup();
    const { props } = setup();
    props.setHotkey.mockRejectedValueOnce(new Error("already registered"));
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.keyboard("{Control>}{Alt>}n{/Alt}{/Control}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Another app may own it/);
    expect(props.saveSettings).not.toHaveBeenCalled();
  });

  it("cancels recording with Escape", async () => {
    const user = userEvent.setup();
    const { props } = setup();
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByText(/Press the new shortcut/)).not.toBeInTheDocument();
    expect(props.suspendHotkey).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("won't save over an invalid settings.json", async () => {
    setup({ settings: "{" });
    expect(await screen.findByRole("alert")).toHaveTextContent(/settings.json is not valid JSON/);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("requires a model for OpenAI-compatible endpoints", async () => {
    const user = userEvent.setup();
    const { props } = setup();
    await user.clear(await screen.findByLabelText("Model"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Enter a model/);
    expect(props.saveSettings).not.toHaveBeenCalled();
  });

  it("saves the daily digest right away, keeping the rest of settings.json", async () => {
    const user = userEvent.setup();
    const { props, saved } = setup();
    const toggle = await screen.findByRole("switch", { name: /Morning summary/ });
    expect(toggle).toBeChecked();
    expect(screen.getByLabelText("Digest time")).toHaveValue("08:00");

    await user.click(toggle);
    expect(saved()).toMatchObject({
      llm: { model: "llama3.2:latest", timeout_ms: 5000 },
      digest: { enabled: false, time: "08:00" },
    });
    expect(props.notifyChanged).toHaveBeenCalled();
    expect(screen.queryByLabelText("Digest time")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("turns the prompt before a delete off and on right away", async () => {
    const user = userEvent.setup();
    const { props, saved } = setup();
    const toggle = await screen.findByRole("switch", { name: /Ask before deleting/ });
    expect(toggle).toBeChecked();

    await user.click(toggle);
    expect(saved()).toMatchObject({
      llm: { model: "llama3.2:latest", timeout_ms: 5000 },
      notes: { confirm_delete: false },
    });
    expect(props.notifyChanged).toHaveBeenCalled();
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(saved()).not.toHaveProperty("notes");
  });

  it("turns launch at login on right away", async () => {
    const user = userEvent.setup();
    const { props } = setup();
    const box = await screen.findByLabelText(/Open flow at login/);
    await user.click(box);
    expect(props.setLaunchAtLogin).toHaveBeenCalledWith(true);
    await waitFor(() => expect(box).toBeChecked());
  });
});

describe("SettingsView in the main window", () => {
  function inMainWindow() {
    const { props, saved } = fakes();
    render(
      <MainWindow
        loadNotes={async () => []}
        setStatus={async () => {}}
        deleteNote={async () => {}}
        setDetails={async () => {}}
        onNotesChanged={() => () => {}}
        // Mounted fresh on each open, so no onShown subscription.
        renderSettings={() => <SettingsView {...props} />}
      />,
    );
    return { props, saved };
  }

  it("opens from the gear, saves through the same form, and closes back to the list", async () => {
    const user = userEvent.setup();
    const { props, saved } = inMainWindow();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    await user.clear(await within(dialog).findByLabelText("Model"));
    await user.type(within(dialog).getByLabelText("Model"), "qwen3");
    await user.type(within(dialog).getByLabelText("API key"), "sk-local");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Saved."));
    expect(saved()).toMatchObject({ llm: { model: "qwen3" } });
    expect(props.setApiKey).toHaveBeenCalledWith("openai-compatible", "sk-local");
    expect(props.notifyChanged).toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText(/No notes yet/)).toBeInTheDocument();
  });

  it("rereads settings each time it opens", async () => {
    const user = userEvent.setup();
    const { props } = inMainWindow();
    await user.keyboard("{Control>},{/Control}");
    await screen.findByLabelText("Model");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByLabelText("Model");
    expect(props.load).toHaveBeenCalledTimes(2);
  });

  it("keeps Escape for the shortcut recorder instead of closing", async () => {
    const user = userEvent.setup();
    const { props } = inMainWindow();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.keyboard("{Escape}");
    expect(props.suspendHotkey).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });
});

describe("SettingsView with Apple's on-device model", () => {
  const APPLE = JSON.stringify({ llm: { provider: "apple", model: "llama3.2:latest" } });

  it("hides the model and key fields and says it's ready", async () => {
    const { props } = fakes({ settings: APPLE });
    render(<SettingsView {...props} appleAvailability={vi.fn(async () => "available" as const)} />);
    expect(await screen.findByRole("combobox", { name: "Provider" })).toHaveTextContent(
      "Apple Intelligence",
    );
    expect(await screen.findByText(/Ready\. Notes are sorted on this Mac/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("API key")).not.toBeInTheDocument();
  });

  it("explains when Apple Intelligence is off and opens System Settings", async () => {
    const user = userEvent.setup();
    const openAppleSettings = vi.fn(async () => {});
    const { props } = fakes({ settings: APPLE });
    render(
      <SettingsView
        {...props}
        appleAvailability={vi.fn(async () => "apple_intelligence_not_enabled" as const)}
        openAppleSettings={openAppleSettings}
      />,
    );
    expect(await screen.findByText(/Apple Intelligence is turned off/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(openAppleSettings).toHaveBeenCalledTimes(1);
  });

  it("is the default provider and keeps the Ollama model when switched to", async () => {
    const user = userEvent.setup();
    const { props, saved } = fakes();
    render(<SettingsView {...props} appleAvailability={vi.fn(async () => "available" as const)} />);
    await pickProvider(user, "Apple Intelligence");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saved()).toMatchObject({ llm: { provider: "apple", model: "llama3.2:latest" } }),
    );
    await user.click(screen.getByRole("combobox", { name: "Provider" }));
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Apple Intelligence");
  });
});
