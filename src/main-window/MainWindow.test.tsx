import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Note, NoteStatus } from "../domain/note";
import { MainWindow } from "./MainWindow";

beforeAll(() => {
  // jsdom has no layout, so no scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
});

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    raw_text: `raw ${id}`,
    title: `Title ${id}`,
    domain: "school",
    due: null,
    due_confidence: "none",
    status: "open",
    enrichment_status: "done",
    created_at: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

function setup(initial: Note[]) {
  let notes = initial;
  let changed: () => void = () => {};
  const loadNotes = vi.fn(async () => notes);
  const setStatus = vi.fn(async (id: string, status: NoteStatus) => {
    notes = notes.map((n) => (n.id === id ? { ...n, status } : n));
  });
  const setTitle = vi.fn(async (id: string, title: string) => {
    notes = notes.map((n) => (n.id === id ? { ...n, title } : n));
  });
  const unsubscribe = vi.fn();
  const onNotesChanged = (cb: () => void) => {
    changed = cb;
    return unsubscribe;
  };
  const view = render(
    <MainWindow
      loadNotes={loadNotes}
      setStatus={setStatus}
      setTitle={setTitle}
      onNotesChanged={onNotesChanged}
      timeZone="America/Los_Angeles"
    />,
  );
  return {
    ...view,
    loadNotes,
    setStatus,
    setTitle,
    unsubscribe,
    replace: (next: Note[]) => {
      notes = next;
      act(() => changed());
    },
  };
}

const selected = () =>
  screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true");

describe("MainWindow", () => {
  it("groups notes with un-enriched ones first, shown by raw text", async () => {
    setup([
      note("a", { domain: "career", title: "Apply to Stripe" }),
      note("b", {
        domain: null,
        title: null,
        enrichment_status: "pending",
        raw_text: "call mom tmrw",
      }),
      note("c", { domain: null, title: null, enrichment_status: "failed", raw_text: "asdf" }),
      note("d", {
        title: "Email Prof Lee",
        due: "2026-12-18T17:00:00.000Z",
        due_confidence: "fuzzy",
      }),
    ]);

    const groups = await screen.findAllByRole("listbox");
    expect(groups.map((g) => g.getAttribute("aria-labelledby"))).toEqual([
      "group-unsorted",
      "group-school",
      "group-career",
    ]);
    const unsorted = within(groups[0] as HTMLElement);
    expect(unsorted.getByText("call mom tmrw")).toBeInTheDocument();
    expect(unsorted.getByText("asdf")).toBeInTheDocument();
    expect(unsorted.getByText("couldn't sort")).toBeInTheDocument();
    expect(within(groups[1] as HTMLElement).getByText("Fri, Dec 18")).toBeInTheDocument();
  });

  it("shows an empty state with the capture shortcut", async () => {
    setup([]);
    expect(await screen.findByText(/No notes yet/)).toBeInTheDocument();
  });

  it("moves with arrows and j/k, and toggles done with space and x", async () => {
    const user = userEvent.setup();
    const { setStatus } = setup([note("a", { title: "First" }), note("b", { title: "Second" })]);
    await screen.findByText("First");

    expect(selected()).toHaveTextContent("First");
    await user.keyboard("{ArrowDown}");
    expect(selected()).toHaveTextContent("Second");
    await user.keyboard("k");
    expect(selected()).toHaveTextContent("First");
    await user.keyboard("j");

    await user.keyboard(" ");
    expect(setStatus).toHaveBeenLastCalledWith("b", "done");
    await waitFor(() => expect(screen.getByText("Second").closest("li")).toHaveClass("note-done"));

    // Done notes sink to the bottom; the selection follows the note.
    expect(selected()).toHaveTextContent("Second");
    await user.keyboard("x");
    expect(setStatus).toHaveBeenLastCalledWith("b", "open");
    await waitFor(() =>
      expect(screen.getByText("Second").closest("li")).not.toHaveClass("note-done"),
    );
  });

  it("toggles with the checkbox", async () => {
    const user = userEvent.setup();
    const { setStatus } = setup([note("a", { title: "First" })]);
    await user.click(await screen.findByRole("checkbox", { name: "Mark done" }));
    expect(setStatus).toHaveBeenCalledWith("a", "done");
    expect(await screen.findByRole("checkbox", { name: "Reopen" })).toBeChecked();
  });

  it("edits the title with Enter, keeping the raw text as a tooltip", async () => {
    const user = userEvent.setup();
    const { setTitle, setStatus } = setup([
      note("a", { title: "Call Scott", raw_text: "call scott 3:30" }),
    ]);
    await screen.findByText("Call Scott");

    await user.keyboard("{Enter}");
    const input = screen.getByRole("textbox", { name: "Edit title" });
    expect(input).toHaveValue("Call Scott");
    expect(input).toHaveFocus();

    // Typing doesn't trigger list shortcuts (x, j, space).
    await user.clear(input);
    await user.type(input, "Call Scott about the x offer{Enter}");
    expect(setTitle).toHaveBeenCalledWith("a", "Call Scott about the x offer");
    expect(setStatus).not.toHaveBeenCalled();
    const text = await screen.findByText("Call Scott about the x offer");
    expect(text).toHaveAttribute("title", "call scott 3:30");
  });

  it("cancels an edit with Escape and ignores blank titles", async () => {
    const user = userEvent.setup();
    const { setTitle } = setup([note("a", { title: "Call Scott" })]);
    await screen.findByText("Call Scott");

    await user.keyboard("e");
    await user.type(screen.getByRole("textbox", { name: "Edit title" }), " now{Escape}");
    expect(screen.queryByRole("textbox", { name: "Edit title" })).not.toBeInTheDocument();
    expect(screen.getByText("Call Scott")).toBeInTheDocument();

    await user.keyboard("e");
    await user.clear(screen.getByRole("textbox", { name: "Edit title" }));
    await user.keyboard("{Enter}");
    expect(setTitle).not.toHaveBeenCalled();
    expect(screen.getByText("Call Scott")).toBeInTheDocument();
  });

  it("edits on a single click and saves on blur", async () => {
    const user = userEvent.setup();
    const { setTitle } = setup([note("a", { title: "First" }), note("b", { title: "Second" })]);
    await user.click(await screen.findByText("First"));
    await user.type(screen.getByRole("textbox", { name: "Edit title" }), "!");
    await user.click(screen.getByText("Second"));
    expect(setTitle).toHaveBeenCalledWith("a", "First!");
  });

  it("reloads when notes change elsewhere and unsubscribes on unmount", async () => {
    const { replace, unmount, unsubscribe } = setup([
      note("a", { domain: null, title: null, enrichment_status: "pending", raw_text: "call mom" }),
    ]);
    await screen.findByText("call mom");

    replace([note("a", { domain: "personal", title: "Call mom" })]);
    expect(await screen.findByText("Call mom")).toBeInTheDocument();
    expect(screen.queryByText("Unsorted")).not.toBeInTheDocument();

    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("shows an error when loading fails", async () => {
    render(
      <MainWindow
        loadNotes={() => Promise.reject(new Error("database is locked"))}
        setStatus={async () => {}}
        setTitle={async () => {}}
        onNotesChanged={() => () => {}}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("database is locked");
  });

  it("shows the configured hotkey and opens settings from the gear or Ctrl+,", async () => {
    const user = userEvent.setup();
    const openSettings = vi.fn();
    render(
      <MainWindow
        loadNotes={async () => []}
        setStatus={async () => {}}
        setTitle={async () => {}}
        onNotesChanged={() => () => {}}
        hotkey="CmdOrCtrl+Alt+KeyN"
        openSettings={openSettings}
      />,
    );
    expect(await screen.findByText("Ctrl+Alt+N")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.keyboard("{Control>},{/Control}");
    expect(openSettings).toHaveBeenCalledTimes(2);
  });

  it("points to settings when no hotkey is registered", async () => {
    render(
      <MainWindow
        loadNotes={async () => []}
        setStatus={async () => {}}
        setTitle={async () => {}}
        onNotesChanged={() => () => {}}
        hotkey={null}
      />,
    );
    expect(await screen.findByText(/Pick a capture shortcut in Settings/)).toBeInTheDocument();
  });
});
