import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { LlmEnv } from "../enrichment/config";
import type { ModelStatus } from "../enrichment/status";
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

  it("records a new hotkey, and registers and saves it on Save", async () => {
    const user = userEvent.setup();
    const { calls, saved } = setup();
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    expect(screen.getByText(/Press the new shortcut/)).toBeInTheDocument();
    await user.keyboard("{Control>}{Alt>}n{/Alt}{/Control}");
    expect(screen.getByText("Ctrl+Alt+N")).toBeInTheDocument();
    expect(calls).toEqual(["suspend true", "suspend false"]);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(calls.slice(2)).toEqual(["setHotkey CmdOrCtrl+Alt+KeyN", "saveSettings"]);
    expect(saved()).toMatchObject({ capture: { hotkey: "CmdOrCtrl+Alt+KeyN" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("saves nothing when the new hotkey can't be registered, and keeps the changes", async () => {
    const user = userEvent.setup();
    const { props } = setup();
    props.setHotkey.mockRejectedValueOnce(new Error("already registered"));
    await user.click(await screen.findByRole("switch", { name: /Morning summary/ }));
    await user.click(screen.getByRole("button", { name: "Change…" }));
    await user.keyboard("{Control>}{Alt>}n{/Alt}{/Control}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Another app may own it/);
    expect(props.saveSettings).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: /Morning summary/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("puts the old hotkey back when settings can't be written", async () => {
    const user = userEvent.setup();
    const { props } = setup();
    props.saveSettings.mockRejectedValueOnce(new Error("disk full"));
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.keyboard("{Control>}{Alt>}n{/Alt}{/Control}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(props.setHotkey).toHaveBeenLastCalledWith("CmdOrCtrl+Shift+Space");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("keeps the saved hotkey when another one is in use and something else is saved", async () => {
    const user = userEvent.setup();
    // Alt+Space was taken at startup, so the default is in use.
    const { props, saved } = setup({
      settings: JSON.stringify({ capture: { hotkey: "Alt+Space" } }),
    });
    await user.click(await screen.findByRole("switch", { name: /Ask before deleting/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(props.saveSettings).toHaveBeenCalled());
    expect(props.setHotkey).not.toHaveBeenCalled();
    expect(saved()).toEqual({
      capture: { hotkey: "Alt+Space" },
      notes: { confirm_delete: false },
    });
  });

  it("removing a key keeps other unsaved changes", async () => {
    const user = userEvent.setup();
    setup({ api_keys: { "openai-compatible": "sk-x" } });
    await user.type(await screen.findByLabelText("Model"), "x");
    await user.click(screen.getByRole("button", { name: "Remove it" }));
    await waitFor(() =>
      expect(screen.queryByText(/saved in the keychain/)).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Model")).toHaveValue("llama3.2:latestx");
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

  it("says when no model answers, and checks again", async () => {
    const user = userEvent.setup();
    let report: (status: ModelStatus) => void = () => {};
    const check = vi.fn();
    const { props } = fakes();
    const model = {
      subscribe: (callback: (status: ModelStatus) => void) => {
        report = callback;
        return () => {};
      },
      check,
    };
    render(<SettingsView {...props} model={model} />);
    await screen.findByLabelText("Model");
    act(() => report({ state: "none", problem: "No Ollama found.", failures: {} }));
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(check).toHaveBeenCalledTimes(2);
    act(() => report({ state: "ready", problem: null, failures: {} }));
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Check/ })).not.toBeInTheDocument();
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

  it("saves the switches with Save, not when they are clicked", async () => {
    const user = userEvent.setup();
    const { props, saved } = setup();
    const summary = await screen.findByRole("switch", { name: /Morning summary/ });
    const ask = screen.getByRole("switch", { name: /Ask before deleting/ });
    const login = screen.getByRole("switch", { name: /Open flow at login/ });
    const save = screen.getByRole("button", { name: "Save" });
    expect(screen.getByLabelText("Digest time")).toHaveValue("08:00");

    await user.click(summary);
    expect(save).toBeEnabled();
    // Back as it was: nothing to save.
    await user.click(summary);
    expect(save).toBeDisabled();

    await user.click(summary);
    await user.click(ask);
    await user.click(login);
    expect(screen.queryByLabelText("Digest time")).not.toBeInTheDocument();
    expect(props.saveSettings).not.toHaveBeenCalled();
    expect(props.setLaunchAtLogin).not.toHaveBeenCalled();

    await user.click(save);
    await waitFor(() => expect(screen.getByText("Saved.")).toBeInTheDocument());
    expect(saved()).toMatchObject({
      llm: { model: "llama3.2:latest", timeout_ms: 5000 },
      digest: { enabled: false, time: "08:00" },
      notes: { confirm_delete: false },
    });
    expect(props.setLaunchAtLogin).toHaveBeenCalledExactlyOnceWith(true);
    expect(props.notifyChanged).toHaveBeenCalled();
    expect(login).toBeChecked();
    expect(save).toBeDisabled();
  });

  it("keeps only what wasn't saved when launch at login fails", async () => {
    const user = userEvent.setup();
    const { props, saved } = setup();
    props.setLaunchAtLogin.mockRejectedValueOnce(new Error("not permitted"));
    await user.click(await screen.findByRole("switch", { name: /Open flow at login/ }));
    await user.click(screen.getByRole("switch", { name: /Ask before deleting/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not permitted");
    expect(saved()).toMatchObject({ notes: { confirm_delete: false } });

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Saved.")).toBeInTheDocument());
    expect(props.setLaunchAtLogin).toHaveBeenCalledTimes(2);
  });
});

describe("SettingsView in the main window", () => {
  function inMainWindow() {
    let openNote: (id: string) => void = () => {};
    const { props, saved } = fakes();
    render(
      <MainWindow
        loadNotes={async () => []}
        setStatus={async () => {}}
        deleteNote={async () => {}}
        setDetails={async () => {}}
        onNotesChanged={() => () => {}}
        // Mounted fresh on each open, so no onShown subscription.
        renderSettings={(onDirtyChange) => (
          <SettingsView {...props} onDirtyChange={onDirtyChange} />
        )}
        onOpenNoteRequested={(callback) => {
          openNote = callback;
          return () => {};
        }}
      />,
    );
    return { props, saved, clickReminder: (id: string) => act(() => openNote(id)) };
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

  it("asks before leaving with unsaved changes; Back keeps them, Discard drops them", async () => {
    const user = userEvent.setup();
    const { props, saved } = inMainWindow();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    const ask = await screen.findByRole("switch", { name: /Ask before deleting/ });
    await user.click(ask);
    const settings = screen.getByRole("dialog", { name: "Settings" });

    await user.click(screen.getByRole("button", { name: "Done" }));
    const prompt = screen.getByRole("alertdialog", { name: "Discard your changes?" });
    const back = within(prompt).getByRole("button", { name: "Back" });
    expect(back).toHaveFocus();
    expect(settings).toHaveAttribute("inert");
    await user.click(back);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(settings).not.toHaveAttribute("inert");
    expect(ask).not.toBeChecked();

    // Escape leaves the same way; in the prompt it means Back.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(settings).not.toHaveClass("is-leaving");

    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(props.saveSettings).not.toHaveBeenCalled();
    expect(saved()).not.toHaveProperty("notes");
  });

  it("just closes after Save, or with nothing changed", async () => {
    const user = userEvent.setup();
    const { saved } = inMainWindow();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(await screen.findByRole("switch", { name: /Ask before deleting/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Saved.")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saved()).toMatchObject({ notes: { confirm_delete: false } });

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByLabelText("Model");
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("asks too when a clicked reminder would leave settings", async () => {
    const user = userEvent.setup();
    const { clickReminder } = inMainWindow();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.type(await screen.findByLabelText("Model"), "x");
    clickReminder("a");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Model")).toHaveValue("llama3.2:latestx");
    clickReminder("a");
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("leaving while a shortcut is recorded gives the old one back", async () => {
    const user = userEvent.setup();
    const { props } = inMainWindow();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(props.suspendHotkey).toHaveBeenLastCalledWith(false);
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
