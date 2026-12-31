import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { NoteDetails } from "../db/notes";
import type { Note, NoteStatus } from "../domain/note";
import type { Thread } from "../domain/thread";
import { readText } from "../llm/title";
import { applyDetails } from "./details";
import { MainWindow, type MainWindowProps } from "./MainWindow";

beforeAll(() => {
  // jsdom has no layout, so no scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
});

/** Fixes today's date (timers stay real), so dates written in a test stay in the future. */
function setToday(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
}

afterEach(() => {
  vi.useRealTimers();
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
    done_at: null,
    urgency: null,
    recurrence: null,
    snoozed_until: null,
    remind_before: null,
    armed_at: null,
    reminded_at: null,
    recurrence_day: null,
    repeat_of: null,
    edited: 0,
    ...overrides,
  };
}

function setup(initial: Note[], props: Partial<MainWindowProps> = {}) {
  let notes = initial;
  let changed: () => void = () => {};
  const loadNotes = vi.fn(async () => notes);
  const setStatus = vi.fn(async (id: string, status: NoteStatus) => {
    notes = notes.map((n) =>
      n.id === id
        ? { ...n, status, done_at: status === "done" ? new Date().toISOString() : null }
        : n,
    );
  });
  const deleteNote = vi.fn(async (id: string) => {
    notes = notes.filter((n) => n.id !== id);
  });
  const setDetails = vi.fn(async (id: string, details: NoteDetails) => {
    notes = notes.map((n) => (n.id === id ? applyDetails(n, details) : n));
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
      deleteNote={deleteNote}
      setDetails={setDetails}
      onNotesChanged={onNotesChanged}
      timeZone="America/Los_Angeles"
      {...props}
    />,
  );
  return {
    ...view,
    loadNotes,
    setStatus,
    deleteNote,
    setDetails,
    unsubscribe,
    current: () => notes,
    replace: (next: Note[]) => {
      notes = next;
      act(() => changed());
    },
  };
}

const selected = () =>
  screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true");
const editor = () => screen.queryByRole("group", { name: "Note details" });
const row = (text: string) => screen.getByText(text, { selector: ".note-text" }).closest("li");

describe("MainWindow", () => {
  it("groups notes with un-enriched ones first, shown by raw text", async () => {
    setToday("2026-12-14T18:00:00.000Z");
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
        title: "Email Prof Okafor",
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

  it("starts with nothing selected; arrows and j/k select and move, Escape clears", async () => {
    const user = userEvent.setup();
    setup([note("a", { title: "First" }), note("b", { title: "Second" })]);
    await screen.findByText("First");
    expect(selected()).toBeUndefined();
    expect(editor()).not.toBeInTheDocument();

    await user.keyboard("{ArrowDown}");
    expect(selected()).toHaveTextContent("First");
    await user.keyboard("{ArrowDown}");
    expect(selected()).toHaveTextContent("Second");
    await user.keyboard("k");
    expect(selected()).toHaveTextContent("First");
    await user.keyboard("j");
    expect(selected()).toHaveTextContent("Second");

    await user.keyboard("{Escape}");
    expect(selected()).toBeUndefined();
    await waitFor(() => expect(editor()).not.toBeInTheDocument());

    await user.keyboard("{ArrowUp}");
    expect(selected()).toHaveTextContent("Second");
  });

  it("selects a row on click and opens its details, without repeating the text", async () => {
    const user = userEvent.setup();
    setup([
      note("a", {
        title: "Call Jordan",
        raw_text: "call jordan fri 3:30",
        domain: "career",
        due: "2099-12-18T23:30:00.000Z",
        due_confidence: "exact",
      }),
      note("b", { title: "Second", due: "2099-12-16T18:00:00.000Z", due_confidence: "fuzzy" }),
    ]);
    await screen.findByText("Call Jordan");
    await user.click(screen.getByText(/Dec 18, 3:30 PM/));

    expect(selected()).toHaveTextContent("Call Jordan");
    const panel = within(editor() as HTMLElement);
    expect(panel.getByLabelText("Date")).toHaveValue("2099-12-18");
    expect(panel.getByLabelText("Time")).toHaveValue("15:30");
    expect(panel.getByLabelText("Domain")).toHaveValue("career");
    // The title is not shown again in the details.
    expect(panel.queryByRole("textbox")).not.toBeInTheDocument();
    expect(editor()).not.toHaveTextContent(/Call Jordan/);
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();

    // Moving to another note closes these details and opens that one's.
    await user.click(screen.getByText(/Dec 16/).closest("li") as HTMLElement);
    await waitFor(() =>
      expect(screen.getAllByRole("group", { name: "Note details" })).toHaveLength(1),
    );
    expect(selected()).toHaveTextContent("Second");
  });

  it("toggles done with space and x on the selected note", async () => {
    const user = userEvent.setup();
    const { setStatus } = setup([note("a", { title: "First" }), note("b", { title: "Second" })]);
    await screen.findByText("First");

    await user.keyboard(" ");
    expect(setStatus).not.toHaveBeenCalled();

    await user.keyboard("jj ");
    expect(setStatus).toHaveBeenLastCalledWith("b", "done");
    await waitFor(() => expect(row("Second")).toHaveClass("note-done"));

    // Done notes sink to the bottom; the selection follows the note.
    expect(selected()).toHaveTextContent("Second");
    await user.keyboard("x");
    expect(setStatus).toHaveBeenLastCalledWith("b", "open");
    await waitFor(() => expect(row("Second")).not.toHaveClass("note-done"));
  });

  it("toggles with the custom done control by click and by keyboard", async () => {
    const user = userEvent.setup();
    const { setStatus } = setup([note("a", { title: "First" })]);
    const control = await screen.findByRole("checkbox", { name: "Mark done" });
    expect(control.tagName).toBe("BUTTON");
    expect(control).not.toBeChecked();

    await user.click(control);
    expect(setStatus).toHaveBeenCalledWith("a", "done");
    expect(await screen.findByRole("checkbox", { name: "Reopen" })).toBeChecked();
    // A click on the box neither selects the note nor opens its details.
    expect(selected()).toBeUndefined();
    expect(editor()).not.toBeInTheDocument();

    // Focus it and press Space: it toggles once.
    act(() => screen.getByRole("checkbox", { name: "Reopen" }).focus());
    expect(screen.getByRole("checkbox", { name: "Reopen" })).toHaveFocus();
    await user.keyboard(" ");
    expect(setStatus).toHaveBeenCalledTimes(2);
    expect(setStatus).toHaveBeenLastCalledWith("a", "open");
    expect(await screen.findByRole("checkbox", { name: "Mark done" })).not.toBeChecked();
  });

  it("edits the title in place from Enter, keeping the raw text untouched", async () => {
    const user = userEvent.setup();
    const { setDetails, setStatus } = setup([
      note("a", { title: "Call Jordan", raw_text: "call jordan 3:30" }),
    ]);
    await screen.findByText("Call Jordan");

    await user.keyboard("{Enter}");
    const input = await screen.findByLabelText("Title");
    expect(input).toHaveValue("Call Jordan");
    await waitFor(() => expect(input).toHaveFocus());
    // The caret goes to the end; the text is not all selected.
    expect(input).toHaveProperty("selectionStart", "Call Jordan".length);
    expect(input).toHaveProperty("selectionEnd", "Call Jordan".length);
    // In place: the field sits in the row, not in the details below it.
    expect(input.closest(".note-row")).not.toBeNull();
    expect(screen.queryByText("Call Jordan", { selector: ".note-text" })).toBeNull();

    // Typing doesn't trigger list shortcuts (x, j, space).
    await user.clear(input);
    await user.type(input, "Call Jordan about the x offer{Enter}");
    expect(setDetails).toHaveBeenCalledWith("a", { title: "Call Jordan about the x offer" });
    expect(setStatus).not.toHaveBeenCalled();
    expect(input).not.toBeInTheDocument();
    const text = await screen.findByText("Call Jordan about the x offer", {
      selector: ".note-text",
    });
    expect(text).toHaveAttribute("title", "call jordan 3:30");
    expect(selected()).toHaveTextContent("Call Jordan about the x offer");
  });

  it("reverts with Escape and keeps the old title when the field is blank", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([note("a", { title: "Call Jordan" })]);
    await screen.findByText("Call Jordan");

    await user.keyboard("e");
    await user.type(await screen.findByLabelText("Title"), " now{Escape}");
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
    expect(screen.getByText("Call Jordan", { selector: ".note-text" })).toBeInTheDocument();
    // The details stay open; a second Escape closes them.
    expect(editor()).toBeInTheDocument();

    await user.click(screen.getByText("Call Jordan"));
    await user.clear(screen.getByLabelText("Title"));
    await user.keyboard("{Enter}");
    expect(setDetails).not.toHaveBeenCalled();
    expect(screen.getByText("Call Jordan", { selector: ".note-text" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(editor()).not.toBeInTheDocument());
  });

  it("edits the title on a single click and saves when moving to another note", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([note("a", { title: "First" }), note("b", { title: "Second" })]);
    await user.click(await screen.findByText("First"));
    const input = screen.getByLabelText("Title");
    await waitFor(() => expect(input).toHaveFocus());
    expect((input as HTMLInputElement).selectionStart).toBe(
      (input as HTMLInputElement).selectionEnd,
    );
    await user.type(input, "!");
    await user.click(screen.getByText("Second"));
    expect(setDetails).toHaveBeenCalledWith("a", { title: "First!" });
    expect(await screen.findByText("First!", { selector: ".note-text" })).toBeInTheDocument();
  });

  it("saves a date and time as an exact instant in the user's zone, and clears it", async () => {
    setToday("2026-12-14T18:00:00.000Z");
    const user = userEvent.setup();
    const { setDetails, current } = setup([note("a", { title: "Call Jordan" })]);
    await screen.findByText("Call Jordan");
    await user.click(row("Call Jordan") as HTMLElement);
    const panel = within(editor() as HTMLElement);
    // Unset fields don't show a date or time the note doesn't have.
    expect(panel.queryByLabelText("Date")).not.toBeInTheDocument();
    expect(panel.queryByLabelText("Time")).not.toBeInTheDocument();

    await user.click(panel.getByRole("button", { name: "Add date" }));
    const date = panel.getByLabelText("Date");
    fireEvent.change(date, { target: { value: "2026-12-18" } });
    fireEvent.blur(date);
    expect(setDetails).toHaveBeenLastCalledWith("a", {
      due: { due: "2026-12-18T17:00:00.000Z", due_confidence: "fuzzy" },
    });

    await user.click(await panel.findByRole("button", { name: "Add time" }));
    const time = panel.getByLabelText("Time");
    fireEvent.change(time, { target: { value: "15:30" } });
    fireEvent.blur(time);
    expect(setDetails).toHaveBeenLastCalledWith("a", {
      due: { due: "2026-12-18T23:30:00.000Z", due_confidence: "exact" },
    });
    expect(await screen.findByText("Fri, Dec 18, 3:30 PM")).toBeInTheDocument();
    expect(current()[0]).toMatchObject({ raw_text: "raw a", due_confidence: "exact" });

    await user.click(panel.getByRole("button", { name: "Clear date" }));
    expect(setDetails).toHaveBeenLastCalledWith("a", { due: null });
    await waitFor(() => expect(screen.queryByText(/Dec 18/)).not.toBeInTheDocument());
    expect(current()[0]).toMatchObject({ due: null, due_confidence: "none" });
  });

  it("sets a time on a note that has a day but no time", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([
      note("a", { due: "2026-12-18T17:00:00.000Z", due_confidence: "fuzzy" }),
    ]);
    await user.click(await screen.findByText("Title a"));
    await user.click(screen.getByRole("button", { name: "Add time" }));
    const time = screen.getByLabelText("Time");
    expect(time).toHaveFocus();
    expect(time).toHaveValue("09:00");
    fireEvent.change(time, { target: { value: "15:30" } });
    fireEvent.blur(time);
    expect(setDetails).toHaveBeenCalledWith("a", {
      due: { due: "2026-12-18T23:30:00.000Z", due_confidence: "exact" },
    });

    await user.click(screen.getByRole("button", { name: "Clear time" }));
    expect(setDetails).toHaveBeenLastCalledWith("a", {
      due: { due: "2026-12-18T17:00:00.000Z", due_confidence: "fuzzy" },
    });
    expect(screen.getByRole("button", { name: "Add time" })).toBeInTheDocument();
  });

  it("keeps the field while it is retyped, and Escape undoes Add time", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([note("a")]);
    await user.click(await screen.findByText("Title a"));
    await user.click(screen.getByRole("button", { name: "Add time" }));
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "" } });
    expect(screen.getByLabelText("Time")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Add time" })).toBeInTheDocument();
    expect(setDetails).not.toHaveBeenCalled();
  });

  it("shows the date on a snoozed row too", async () => {
    setup([
      note("a", {
        due: "2099-12-18T23:30:00.000Z",
        due_confidence: "exact",
        snoozed_until: "2099-12-17T17:00:00.000Z",
      }),
    ]);
    expect(await screen.findByText(/^Snoozed · /)).toBeInTheDocument();
    expect(screen.getByText(/Dec 18.*3:30/)).toBeInTheDocument();
  });

  it("sets a time on a note with no date, on the next day that time comes round", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-18T22:00:00.000Z") });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      const { setDetails } = setup([note("a")]);
      await user.click(await screen.findByText("Title a"));
      await user.click(screen.getByRole("button", { name: "Add time" }));
      const time = screen.getByLabelText("Time");
      // Passing through an earlier time while typing doesn't fix the day.
      fireEvent.change(time, { target: { value: "03:30" } });
      fireEvent.change(time, { target: { value: "15:30" } });
      expect(setDetails).not.toHaveBeenCalled();
      fireEvent.blur(time);
      expect(setDetails).toHaveBeenCalledExactlyOnceWith("a", {
        due: { due: "2026-12-18T23:30:00.000Z", due_confidence: "exact" },
      });
      expect(screen.getByLabelText("Date")).toHaveValue("2026-12-18");
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves a note to the domain picked in the details, right away", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([
      note("a", { title: null, domain: null, enrichment_status: "pending", raw_text: "call mom" }),
    ]);
    await user.click(await screen.findByText("call mom"));
    await user.selectOptions(screen.getByLabelText("Domain"), "personal");
    expect(setDetails).toHaveBeenCalledWith("a", { domain: "personal" });
    await waitFor(() =>
      expect(screen.getByRole("listbox").getAttribute("aria-labelledby")).toBe("group-personal"),
    );
  });

  it("sets urgency from the details right away, flags the row and clears it", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([note("a")]);
    await user.click(await screen.findByText("Title a"));
    expect(screen.getByLabelText("Urgency")).toHaveValue("");
    await user.selectOptions(screen.getByLabelText("Urgency"), "High");
    expect(setDetails).toHaveBeenCalledWith("a", { urgency: 3 });
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "High urgency" })).toBeInTheDocument(),
    );
    await user.selectOptions(screen.getByLabelText("Urgency"), "No urgency");
    expect(setDetails).toHaveBeenLastCalledWith("a", { urgency: null });
    await waitFor(() => expect(screen.queryByRole("img", { name: /urgency/ })).toBeNull());
  });

  it("keeps the tools on the draggable title bar, out of reach while a page is open", async () => {
    const user = userEvent.setup();
    setup([note("a")], { cropOut: vi.fn(), renderSettings: () => <p>settings form</p> });
    await screen.findByText("Title a");
    const titlebar = screen.getByRole("banner");
    expect(titlebar).toHaveAttribute("data-tauri-drag-region");
    const tools = within(titlebar).getAllByRole("button");
    expect(tools.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Archive",
      "Settings",
      "Mini window",
    ]);
    const group = tools[0]?.parentElement;
    expect(group).not.toHaveAttribute("inert");
    await user.click(within(titlebar).getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    expect(group).toHaveAttribute("inert");
  });

  it("crops out from the title bar, closing the editor first", async () => {
    const user = userEvent.setup();
    const cropOut = vi.fn();
    setup([note("a")], { cropOut });
    await user.click(await screen.findByText("Title a"));
    expect(editor()).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Mini window" }));
    expect(cropOut).toHaveBeenCalledOnce();
    await waitFor(() => expect(selected()).toBeUndefined());
  });

  it("opens the note whose reminder was clicked, closing settings first", async () => {
    let open: (id: string) => void = () => {};
    const onOpenNoteRequested = (cb: (id: string) => void) => {
      open = cb;
      return () => {};
    };
    setup(
      [note("a"), note("b"), note("gone", { status: "done", done_at: "2026-12-11T00:00:00.000Z" })],
      {
        onOpenNoteRequested,
        renderSettings: () => <p>settings form</p>,
      },
    );
    await screen.findByText("Title a");
    await userEvent.setup().click(screen.getByRole("button", { name: "Settings" }));
    act(() => open("b"));
    await waitFor(() => expect(selected()).toBe(row("Title b")));
    expect(editor()).not.toBeNull();
    act(() => open("gone"));
    await waitFor(() => expect(selected()).toBe(row("Title b")));
  });

  it("shows today's notes when the daily digest is clicked", async () => {
    let open: (id: string) => void = () => {};
    const today = new Date(Date.now() + 60_000).toISOString();
    setup([note("a", { title: "Due now", due: today, due_confidence: "exact" }), note("b")], {
      onOpenNoteRequested: (cb) => {
        open = cb;
        return () => {};
      },
    });
    await screen.findByText("Title b");
    act(() => open("flow-digest"));
    await waitFor(() => expect(screen.queryByText("Title b")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Today/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("sets a repeat from the details and marks the row", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([note("a")]);
    await user.click(await screen.findByText("Title a"));
    await user.selectOptions(screen.getByLabelText("Repeat"), "Every week");
    expect(setDetails).toHaveBeenCalledWith("a", {
      recurrence: "weekly",
      // Without a date it gets its first one, so it reminds from the start.
      due: { due: expect.any(String) as string, due_confidence: "fuzzy" },
    });
    expect(await screen.findByRole("img", { name: "Repeats: every week" })).toBeInTheDocument();
  });

  it("snoozes from the details, shows until when, and wakes", async () => {
    const user = userEvent.setup();
    const { setDetails } = setup([note("a")]);
    await user.click(await screen.findByText("Title a"));
    const before = Date.now();
    await user.selectOptions(screen.getByLabelText("Snooze"), "1 hour");
    const [, details] = setDetails.mock.lastCall ?? [];
    const until = Date.parse(details?.snoozed_until ?? "");
    expect(until - before).toBeGreaterThanOrEqual(3_600_000 - 1000);
    expect(until - before).toBeLessThan(3_600_000 + 5000);
    expect(await screen.findByText(/^Snoozed · /)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Snooze"), "Wake now");
    expect(setDetails).toHaveBeenLastCalledWith("a", { snoozed_until: null });
    await waitFor(() => expect(screen.queryByText(/^Snoozed · /)).not.toBeInTheDocument());
  });

  it("marks overdue notes in red", async () => {
    const due = new Date(Date.now() - 2 * 86_400_000).toISOString();
    setup([note("a", { title: "Late", due, due_confidence: "fuzzy" })]);
    expect(await screen.findByText(/^Overdue · /)).toHaveClass("note-due", "is-overdue");
  });

  it("has no crop-out button without cropOut", async () => {
    setup([note("a")]);
    await screen.findByText("Title a");
    expect(screen.queryByRole("button", { name: "Mini window" })).toBeNull();
  });

  it("reloads when notes change elsewhere and unsubscribes on unmount", async () => {
    const { replace, unmount, unsubscribe } = setup([
      note("a", { domain: null, title: null, enrichment_status: "pending", raw_text: "call mom" }),
    ]);
    await screen.findByText("call mom");

    replace([note("a", { domain: "personal", title: "Call mom" })]);
    expect(await screen.findByText("Call mom")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Unsorted/ })).not.toBeInTheDocument();

    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("updates an open, untouched editor when enrichment fills the note in", async () => {
    const user = userEvent.setup();
    const { replace } = setup([
      note("a", { domain: null, title: null, enrichment_status: "pending", raw_text: "call mom" }),
    ]);
    await screen.findByText("call mom");
    await user.click(row("call mom") as HTMLElement);
    replace([note("a", { domain: "personal", title: "Call mom", raw_text: "call mom" })]);
    await waitFor(() => expect(screen.getByLabelText("Domain")).toHaveValue("personal"));
    expect(screen.getByText("Call mom", { selector: ".note-text" })).toBeInTheDocument();
  });

  it("shows an error when loading fails", async () => {
    setup([], { loadNotes: () => Promise.reject(new Error("database is locked")) });
    expect(await screen.findByRole("alert")).toHaveTextContent("database is locked");
  });

  it("shows settings in the window from the gear, Ctrl+, and the tray, and fades back", async () => {
    const user = userEvent.setup();
    let requestSettings: () => void = () => {};
    setup([note("a", { title: "First" })], {
      hotkey: "CmdOrCtrl+Alt+KeyN",
      renderSettings: () => <p>the settings form</p>,
      onSettingsRequested: (cb) => {
        requestSettings = cb;
        return () => {};
      },
    });
    expect(await screen.findByText("Ctrl+Alt+N")).toBeInTheDocument();
    const list = screen.getByRole("main");

    await user.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByText("the settings form")).toBeInTheDocument();
    expect(list).toHaveAttribute("inert");
    // List keys are off while settings show.
    await user.keyboard("j");
    expect(selected()).toBeUndefined();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(dialog).toHaveClass("is-leaving");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(list).not.toHaveAttribute("inert");

    await user.keyboard("{Control>},{/Control}");
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    act(() => requestSettings());
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });

  it("closes the editor when settings open", async () => {
    const user = userEvent.setup();
    setup([note("a", { title: "First" })], { renderSettings: () => <p>form</p> });
    await user.click(await screen.findByText("First"));
    await user.keyboard("{Control>},{/Control}");
    expect(selected()).toBeUndefined();
  });

  it("points to settings when no hotkey is registered", async () => {
    setup([], { hotkey: null });
    expect(await screen.findByText(/Pick a capture shortcut in Settings/)).toBeInTheDocument();
  });

  describe("search and quick filters", () => {
    it("filters by the search words, clears with Escape and offers Show all", async () => {
      const user = userEvent.setup();
      setup([
        note("a", { title: "Lab report" }),
        note("b", { title: "Call mom", raw_text: "call mom sunday" }),
      ]);
      await screen.findByText("Lab report");
      const field = screen.getByRole("searchbox", { name: "Search notes" });

      await user.type(field, "sunday");
      expect(screen.queryByText("Lab report")).not.toBeInTheDocument();
      expect(screen.getByText("Call mom")).toBeInTheDocument();

      await user.keyboard("{Escape}");
      expect(field).toHaveValue("");
      expect(screen.getByText("Lab report")).toBeInTheDocument();

      await user.type(field, "zebra");
      expect(screen.getByText(/No notes match/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Show all" }));
      expect(field).toHaveValue("");
      expect(screen.getByText("Call mom")).toBeInTheDocument();
    });

    it("focuses the search with Cmd+F and moves into the list with Enter", async () => {
      const user = userEvent.setup();
      setup([note("a", { title: "Lab report" }), note("b", { title: "Call mom" })]);
      await screen.findByText("Lab report");
      await user.keyboard("{Meta>}f{/Meta}");
      const field = screen.getByRole("searchbox", { name: "Search notes" });
      expect(field).toHaveFocus();
      await user.type(field, "mom{Enter}");
      expect(selected()).toHaveTextContent("Call mom");
    });

    it("toggles a quick filter, which hides the selected note it leaves out", async () => {
      const user = userEvent.setup();
      setup([note("a", { title: "Urgent", urgency: 3 }), note("b", { title: "Calm" })]);
      await user.click(await screen.findByText("Calm"));
      expect(editor()).toBeInTheDocument();

      const chip = screen.getByRole("button", { name: /High urgency/ });
      await user.click(chip);
      expect(chip).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByText("Calm")).not.toBeInTheDocument();
      expect(editor()).not.toBeInTheDocument();

      await user.click(chip);
      expect(chip).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByText("Calm")).toBeInTheDocument();
    });
  });

  describe("archive", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("keeps a ticked note for 5 seconds, then moves it to the archive", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      setup([note("a", { title: "First" }), note("b", { title: "Second" })]);
      await screen.findByText("First");
      const box = within(row("First") ?? document.body).getByRole("checkbox", {
        name: "Mark done",
      });
      await user.click(box);

      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(screen.getByText("First")).toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(screen.queryByText("First")).not.toBeInTheDocument();
      expect(screen.getByText("Second")).toBeInTheDocument();
    });

    it("unticking within the 5 seconds keeps the note in the list", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      const { setStatus } = setup([note("a", { title: "First" })]);
      await user.click(await screen.findByRole("checkbox", { name: "Mark done" }));
      await act(() => vi.advanceTimersByTimeAsync(2000));
      await user.click(screen.getByRole("checkbox", { name: "Reopen" }));
      await act(() => vi.advanceTimersByTimeAsync(6000));

      expect(setStatus).toHaveBeenLastCalledWith("a", "open");
      expect(screen.getByRole("checkbox", { name: "Mark done" })).toBeInTheDocument();
    });

    it("hides done notes from the list and shows them in the archive", async () => {
      const user = userEvent.setup();
      setup([
        note("a", { title: "Open one" }),
        note("b", { title: "Done one", status: "done", done_at: new Date().toISOString() }),
      ]);
      await screen.findByText("Open one");
      expect(screen.queryByText("Done one")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Archive" }));
      const archive = screen.getByRole("dialog", { name: "Archive" });
      expect(within(archive).getByText("Done one")).toBeInTheDocument();
      expect(within(archive).getByText("Deleted in 30 days")).toBeInTheDocument();
      expect(within(archive).queryByText("Open one")).not.toBeInTheDocument();

      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Archive" })).not.toBeInTheDocument(),
      );
    });

    it("restores an archived note to the list", async () => {
      const user = userEvent.setup();
      const { setStatus } = setup([
        note("b", { title: "Done one", status: "done", done_at: new Date().toISOString() }),
      ]);
      expect(await screen.findByText(/All done/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Archive" }));
      await user.click(screen.getByRole("button", { name: "Restore Done one" }));

      expect(setStatus).toHaveBeenCalledWith("b", "open");
      expect(await screen.findByText("Nothing archived.")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Done" }));
      expect(await screen.findByText("Done one", { selector: ".note-text" })).toBeInTheDocument();
    });

    it("deletes an archived note after the undo window, unless undone", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      const { deleteNote } = setup([
        note("b", { title: "Done one", status: "done", done_at: new Date().toISOString() }),
      ]);
      await screen.findByText(/All done/);
      await user.click(screen.getByRole("button", { name: "Archive" }));

      await user.click(screen.getByRole("button", { name: "Delete Done one" }));
      expect(await screen.findByText("Nothing archived.")).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent("Deleted “Done one”");
      await user.click(screen.getByRole("button", { name: "Undo" }));
      expect(screen.getByText("Done one")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(6000));
      expect(deleteNote).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Delete Done one" }));
      await act(() => vi.advanceTimersByTimeAsync(6000));
      expect(deleteNote).toHaveBeenCalledWith("b");
      expect(screen.getByText("Nothing archived.")).toBeInTheDocument();
    });

    it("searches the archive", async () => {
      const user = userEvent.setup();
      setup([
        note("a", { title: "Lab report", status: "done", done_at: new Date().toISOString() }),
        note("b", { title: "Call mom", status: "done", done_at: new Date().toISOString() }),
      ]);
      await screen.findByText(/All done/);
      await user.click(screen.getByRole("button", { name: "Archive" }));
      await user.keyboard("{Meta>}f{/Meta}");
      const field = screen.getByRole("searchbox", { name: "Search the archive" });
      expect(field).toHaveFocus();
      await user.type(field, "mom");
      const archive = screen.getByRole("dialog", { name: "Archive" });
      expect(within(archive).queryByText("Lab report")).not.toBeInTheDocument();
      expect(within(archive).getByText("Call mom")).toBeInTheDocument();
    });
  });

  describe("deleting an open note from its row", () => {
    const trash = () => screen.getByRole("button", { name: "Delete note" });
    const prompt = () => screen.queryByRole("alertdialog", { name: "Delete this note?" });

    it("asks first; Cancel, Escape and a click outside keep the note", async () => {
      const user = userEvent.setup();
      const { deleteNote, container } = setup([note("a", { title: "Lab report" })]);
      await screen.findByText("Lab report");

      await user.click(trash());
      expect(prompt()).toHaveTextContent("“Lab report” will be permanently deleted");
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
      expect(selected()).toBeUndefined();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(prompt()).not.toBeInTheDocument();

      await user.click(trash());
      await user.keyboard("{Escape}");
      expect(prompt()).not.toBeInTheDocument();

      await user.click(trash());
      await user.click(container.querySelector(".delete-confirm-backdrop") as HTMLElement);
      expect(prompt()).not.toBeInTheDocument();

      expect(screen.getByText("Lab report")).toBeInTheDocument();
      expect(deleteNote).not.toHaveBeenCalled();
    });

    it("deletes after the undo window without ticking it, unless undone", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      const stopConfirmingDelete = vi.fn(async () => {});
      const { deleteNote, setStatus } = setup([note("a", { title: "Lab report" })], {
        stopConfirmingDelete,
      });
      await screen.findByText("Lab report");

      await user.click(trash());
      await user.click(screen.getByRole("button", { name: "Delete" }));
      expect(screen.queryByText("Lab report")).not.toBeInTheDocument();
      expect(screen.getByText(/No notes yet/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Undo" }));
      expect(screen.getByText("Lab report")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(6000));
      expect(deleteNote).not.toHaveBeenCalled();

      await user.click(trash());
      await user.click(screen.getByRole("button", { name: "Delete" }));
      await act(() => vi.advanceTimersByTimeAsync(6000));
      expect(deleteNote).toHaveBeenCalledExactlyOnceWith("a");
      expect(setStatus).not.toHaveBeenCalled();
      expect(stopConfirmingDelete).not.toHaveBeenCalled();
    });

    it("remembers Don't remind me again only when deleting", async () => {
      const user = userEvent.setup();
      const stopConfirmingDelete = vi.fn(async () => {});
      setup([note("a", { title: "Lab report" })], { stopConfirmingDelete });
      await screen.findByText("Lab report");

      await user.click(trash());
      await user.click(screen.getByRole("checkbox", { name: "Don't remind me again" }));
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(stopConfirmingDelete).not.toHaveBeenCalled();

      await user.click(trash());
      const box = screen.getByRole("checkbox", { name: "Don't remind me again" });
      expect(box).not.toBeChecked();
      await user.click(box);
      await user.click(screen.getByRole("button", { name: "Delete" }));
      expect(stopConfirmingDelete).toHaveBeenCalledOnce();
    });

    it("skips the prompt once turned off, with undo, also while the note is open", async () => {
      const user = userEvent.setup();
      const { setDetails } = setup([note("a", { title: "Lab report" })], {
        confirmDelete: false,
      });
      await user.click(await screen.findByText("Lab report"));
      await user.type(screen.getByRole("textbox", { name: "Title" }), " draft");
      await user.click(trash());
      expect(prompt()).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent("Deleted “Lab report”");
      expect(setDetails).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Undo" }));
      expect(screen.getByText("Lab report")).toBeInTheDocument();
    });

    it("says when a repeat stops", async () => {
      const user = userEvent.setup();
      setup([note("a", { title: "Water plants", recurrence: "weekly" })]);
      await screen.findByText("Water plants");
      await user.click(trash());
      expect(prompt()).toHaveTextContent("It will also stop repeating.");
    });
  });

  describe("undo", () => {
    it("shows no toast for a tick, but Cmd+Z takes it back", async () => {
      const user = userEvent.setup();
      const { setStatus } = setup([note("a", { title: "First" })]);
      await user.click(await screen.findByRole("checkbox", { name: "Mark done" }));
      expect(await screen.findByRole("checkbox", { name: "Reopen" })).toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      (document.activeElement as HTMLElement | null)?.blur();
      await user.keyboard("{Meta>}z{/Meta}");
      expect(setStatus).toHaveBeenLastCalledWith("a", "open");
      expect(await screen.findByRole("checkbox", { name: "Mark done" })).toBeInTheDocument();
    });

    it("takes back a detail edit with Cmd+Z", async () => {
      const user = userEvent.setup();
      const { setDetails } = setup([note("a", { urgency: 2 })]);
      await user.click(await screen.findByText("Title a"));
      await user.selectOptions(screen.getByLabelText("Urgency"), "High");
      expect(await screen.findByRole("status")).toHaveTextContent("Changed urgency of “Title a”");
      (document.activeElement as HTMLElement | null)?.blur();
      await user.keyboard("{Meta>}z{/Meta}");
      expect(setDetails).toHaveBeenLastCalledWith("a", { urgency: 2 });
      await waitFor(() => expect(screen.getByLabelText("Urgency")).toHaveValue("2"));
    });

    it("archives a restored note again, keeping when it was done", async () => {
      const user = userEvent.setup();
      const doneAt = "2026-12-12T10:00:00.000Z";
      const { setStatus } = setup([
        note("b", { title: "Done one", status: "done", done_at: doneAt }),
      ]);
      await screen.findByText(/All done/);
      await user.click(screen.getByRole("button", { name: "Archive" }));
      await user.click(screen.getByRole("button", { name: "Restore Done one" }));
      await user.click(await screen.findByRole("button", { name: "Undo" }));
      expect(setStatus).toHaveBeenLastCalledWith("b", "done", doneAt);
    });
  });

  describe("new note field", () => {
    it("saves typed text like the capture bar and clears", async () => {
      const user = userEvent.setup();
      const addNote = vi.fn(async () => {});
      setup([note("a", { title: "First" })], { addNote });
      const field = await screen.findByRole("textbox", { name: "New note" });

      await user.type(field, "  ask maya how much money I owe  {Enter}");
      expect(addNote).toHaveBeenCalledWith("ask maya how much money I owe");
      expect(field).toHaveValue("");

      await user.type(field, "   {Enter}");
      expect(addNote).toHaveBeenCalledTimes(1);
    });

    it("keeps the text when saving fails", async () => {
      const user = userEvent.setup();
      const addNote = vi.fn(async () => {
        throw new Error("disk full");
      });
      setup([], { addNote });
      const field = await screen.findByRole("textbox", { name: "New note" });
      await user.type(field, "call mom{Enter}");
      expect(await screen.findByRole("alert")).toHaveTextContent("Not saved: disk full");
      expect(field).toHaveValue("call mom");
    });

    it("n focuses the field; Escape clears it without closing anything else", async () => {
      const user = userEvent.setup();
      setup([note("a", { title: "First" })], { addNote: vi.fn(async () => {}) });
      await screen.findByText("First");
      await user.keyboard("n");
      const field = screen.getByRole("textbox", { name: "New note" });
      expect(field).toHaveFocus();
      expect(field).toHaveValue("");

      await user.type(field, "draft{Escape}");
      expect(field).toHaveValue("");
      expect(field).not.toHaveFocus();
    });

    it("isn't shown without addNote", async () => {
      setup([note("a", { title: "First" })]);
      await screen.findByText("First");
      expect(screen.queryByRole("textbox", { name: "New note" })).not.toBeInTheDocument();
    });
  });

  describe("threads", () => {
    function thread(noteId: string, body: string, overrides: Partial<Thread> = {}): Thread {
      return {
        note_id: noteId,
        body,
        created_at: "2026-12-10T00:00:00.000Z",
        updated_at: "2026-12-10T00:00:00.000Z",
        prompted_at: null,
        ...overrides,
      };
    }

    function withThreads(threads: Thread[]) {
      let stored = threads;
      const loadThreads = vi.fn(async () => stored);
      const saveThread = vi.fn<(id: string, body: string, base: string) => Promise<string>>(
        async (noteId, body) => {
          stored = [...stored.filter((t) => t.note_id !== noteId), thread(noteId, body)];
          return body;
        },
      );
      const markPrompted = vi.fn(async () => {});
      return { loadThreads, saveThread, markPrompted };
    }

    it("offers quick actions on each open row: snooze an hour and start a thread", async () => {
      const user = userEvent.setup();
      const props = withThreads([]);
      const { setDetails } = setup([note("a", { title: "Meeting with Sam" })], props);
      await screen.findByText("Meeting with Sam");
      await user.click(screen.getByRole("button", { name: "Snooze for an hour" }));
      expect(setDetails.mock.lastCall?.[0]).toBe("a");
      expect(typeof setDetails.mock.lastCall?.[1].snoozed_until).toBe("string");
      expect(screen.getByRole("button", { name: "Add a notes page" })).toBeInTheDocument();
    });

    it("opens a thread page from '+', pre-filled for a meeting, and closes with Escape", async () => {
      const user = userEvent.setup();
      const props = withThreads([]);
      setup([note("a", { title: "Meeting with Sam" })], props);
      await user.click(await screen.findByRole("button", { name: "Add a notes page" }));
      const page = screen.getByRole("dialog", { name: "Notes page: Meeting with Sam" });
      expect(within(page).getAllByRole("textbox", { name: "Heading" })).toHaveLength(3);
      await user.keyboard("budget");
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      // The closing save runs just after the page goes, and an autosave may land mid-word
      // on a slow machine: wait for the last one, which has everything.
      await waitFor(() =>
        expect(props.saveThread.mock.lastCall?.slice(0, 2)).toEqual([
          "a",
          "# Agenda\n- budget\n# Questions\n-\n# Notes\n-",
        ]),
      );
      expect(props.saveThread.mock.calls[0]?.[2]).toBe("# Agenda\n-\n# Questions\n-\n# Notes\n-");
    });

    it("t opens the selected note's thread", async () => {
      const user = userEvent.setup();
      setup([note("a", { title: "First" })], withThreads([]));
      await screen.findByText("First");
      await user.keyboard("{ArrowDown}t");
      expect(screen.getByRole("dialog", { name: "Notes page: First" })).toBeInTheDocument();
    });

    it("shows that a thread exists, with its open checkboxes", async () => {
      setup(
        [note("a", { title: "Sam" })],
        withThreads([thread("a", "- [ ] deck\n- [x] room\n- budget")]),
      );
      expect(
        await screen.findByRole("button", { name: "Open notes page (1 to do)" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add a notes page" })).not.toBeInTheDocument();
    });

    it("searches thread text and shows the line that matched", async () => {
      const user = userEvent.setup();
      setup(
        [note("a", { title: "Meeting with Sam" }), note("b", { title: "Dentist" })],
        withThreads([thread("a", "# Questions\n- ask about budget")]),
      );
      await screen.findByText("Dentist");
      await user.type(screen.getByRole("searchbox"), "budget");
      expect(screen.queryByText("Dentist")).not.toBeInTheDocument();
      expect(screen.getByText("ask about budget")).toBeInTheDocument();
    });

    it("asks once for notes after a meeting has happened", async () => {
      const user = userEvent.setup();
      const props = withThreads([]);
      const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      setup([note("a", { title: "Meeting with Sam", due: past, due_confidence: "exact" })], props);
      await user.click(await screen.findByRole("button", { name: "Add notes" }));
      expect(props.markPrompted).toHaveBeenCalledWith("a");
      const page = screen.getByRole("dialog", { name: "Notes page: Meeting with Sam" });
      const lines = within(page).getAllByRole("textbox");
      expect(document.activeElement).toBe(lines[lines.length - 1]);
    });

    it("links a reminder made from a checkbox back to its thread", async () => {
      const user = userEvent.setup();
      setup(
        [note("a", { title: "Meeting with Sam" }), note("r", { title: "Send deck" })],
        withThreads([thread("a", "- [ ] send deck fri <!-- flow:r -->")]),
      );
      await user.click(
        await screen.findByRole("button", { name: "From the notes page of Meeting with Sam" }),
      );
      expect(
        screen.getByRole("dialog", { name: "Notes page: Meeting with Sam" }),
      ).toBeInTheDocument();
    });

    it("has no thread controls without loadThreads", async () => {
      setup([note("a", { title: "First" })]);
      await screen.findByText("First");
      expect(screen.queryByRole("button", { name: "Add a notes page" })).not.toBeInTheDocument();
    });
  });

  describe("what flow says about itself", () => {
    const failed = note("a", {
      domain: null,
      title: null,
      raw_text: "asdf",
      enrichment_status: "failed",
    });

    it("says no model is connected above Unsorted", async () => {
      const user = userEvent.setup();
      setup([failed], {
        modelStatus: { state: "none", problem: "No Ollama", failures: {} },
        renderSettings: () => <p>The form</p>,
      });
      await screen.findByText(/No model connected/);
      await user.click(screen.getByRole("button", { name: "Set one up" }));
      expect(screen.getByText("The form")).toBeInTheDocument();
    });

    it("says why a note couldn't be sorted, and tries again", async () => {
      const user = userEvent.setup();
      const retryNote = vi.fn();
      setup([failed], {
        modelStatus: { state: "down", problem: null, failures: { a: "fetch failed" } },
        retryNote,
      });
      await user.click(await screen.findByRole("button", { name: "couldn't sort" }));
      expect(screen.getByText(/couldn't be reached/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(retryNote).toHaveBeenCalledWith("a");
      expect(screen.getByRole("button", { name: "Trying…" })).toBeDisabled();
    });

    it("says reminders are off only when a note has one coming", async () => {
      const user = userEvent.setup();
      const turnOnReminders = vi.fn(async () => {});
      const { replace } = setup([note("a")], { remindersOff: true, turnOnReminders });
      await screen.findByText("Title a");
      expect(screen.queryByText(/Reminders are off/)).not.toBeInTheDocument();
      replace([note("a", { due: "2099-12-18T17:00:00.000Z", due_confidence: "exact" })]);
      await user.click(await screen.findByRole("button", { name: "Turn on" }));
      expect(turnOnReminders).toHaveBeenCalled();
    });
  });

  it("says why when reminders can't be turned on", async () => {
    const user = userEvent.setup();
    const turnOnReminders = vi.fn(() => Promise.reject(new Error("macOS won't let flow")));
    setup([note("a", { due: "2099-12-18T17:00:00.000Z", due_confidence: "exact" })], {
      remindersOff: true,
      turnOnReminders,
    });
    await user.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't turn on reminders: macOS won't let flow",
    );
  });

  it("sets an early reminder from the details and shows it on the row", async () => {
    const user = userEvent.setup();
    const due = { due: "2099-12-18T17:00:00.000Z", due_confidence: "exact" } as const;
    const { setDetails } = setup([note("a", due)]);
    await user.click(await screen.findByText("Title a"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Reminder" }), "30");
    expect(setDetails).toHaveBeenCalledWith("a", { remind_before: 30 });
    expect(await screen.findByText("30 min before", { selector: ".note-early" })).toHaveAttribute(
      "title",
      expect.stringMatching(/^Reminds you .*8:30/),
    );
  });

  it("offers a date typed into a title, and shows what was typed first", async () => {
    setToday("2026-12-10T18:00:00.000Z");
    const user = userEvent.setup();
    const readWhen = async (text: string) => readText(text, new Date(), "America/Los_Angeles");
    const { setDetails } = setup([note("a", { title: "Send deck", raw_text: "send deck" })], {
      readWhen,
    });
    await user.click(await screen.findByText("Send deck"));
    await user.keyboard("{End} monday 3pm{Enter}");
    await user.click(await screen.findByRole("button", { name: "Set date" }));
    expect(setDetails).toHaveBeenLastCalledWith("a", {
      due: { due: "2026-12-14T23:00:00.000Z", due_confidence: "exact" },
      title: "Send deck",
    });
    expect(screen.queryByRole("button", { name: "Set date" })).not.toBeInTheDocument();
  });

  it("shows the text as typed when the title differs", async () => {
    const user = userEvent.setup();
    setup([note("a", { raw_text: "send deck fri" })]);
    await user.click(await screen.findByText("Title a"));
    expect(screen.getByText("You typed: send deck fri")).toBeInTheDocument();
  });

  it("keeps a ticked note in place, so the next click can't hit another note", async () => {
    const user = userEvent.setup();
    setup([
      note("a", { due: "2099-12-18T17:00:00.000Z", due_confidence: "exact" }),
      note("b", { due: "2099-12-19T17:00:00.000Z", due_confidence: "exact" }),
    ]);
    await user.click((await screen.findAllByRole("checkbox", { name: "Mark done" }))[0] as Element);
    await screen.findByRole("checkbox", { name: "Reopen" });
    expect(screen.getAllByRole("option").map((o) => o.id)).toEqual(["note-a", "note-b"]);
  });

  it("remembers a delete until its undo window ends", async () => {
    const user = userEvent.setup();
    const pendingDeletes = { add: vi.fn(), remove: vi.fn(), list: () => [] };
    setup([note("a")], { confirmDelete: false, pendingDeletes });
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    expect(pendingDeletes.add).toHaveBeenCalledWith("a");
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(pendingDeletes.remove).toHaveBeenCalledWith("a");
  });

  it("keeps what is typed into the new-note field while a note is saving", async () => {
    const user = userEvent.setup();
    let saved: () => void = () => {};
    const addNote = vi.fn(() => new Promise<void>((resolve) => (saved = resolve)));
    setup([], { addNote });
    const field = await screen.findByRole("textbox", { name: "New note" });
    await user.type(field, "call mom{Enter} buy milk");
    await act(async () => saved());
    expect(field).toHaveValue("buy milk");
  });
});
