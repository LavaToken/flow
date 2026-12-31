import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Note, NoteStatus } from "../domain/note";
import type { Thread } from "../domain/thread";
import { MINI_TICK_MS, MiniWindow, type MiniWindowProps } from "./MiniWindow";

const NOW = new Date("2026-12-16T18:00:00.000Z");
const inHours = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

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

function setup(initial: Note[], props: Partial<MiniWindowProps> = {}) {
  let notes = initial;
  let changed: () => void = () => {};
  let shown: () => void = () => {};
  let clock = NOW;
  const loadNotes = vi.fn(async () => notes);
  const setStatus = vi.fn(async (id: string, status: NoteStatus) => {
    notes = notes.map((n) => (n.id === id ? { ...n, status } : n));
  });
  const expand = vi.fn();
  const fitHeight = vi.fn();
  render(
    <MiniWindow
      loadNotes={loadNotes}
      setStatus={setStatus}
      onNotesChanged={(cb) => {
        changed = cb;
        return () => {};
      }}
      onShown={(cb) => {
        shown = cb;
        return () => {};
      }}
      expand={expand}
      fitHeight={fitHeight}
      timeZone="America/Los_Angeles"
      now={() => clock}
      {...props}
    />,
  );
  return {
    loadNotes,
    setStatus,
    expand,
    replace: (next: Note[]) => {
      notes = next;
      act(() => changed());
    },
    show: () => act(() => shown()),
    setClock: (d: Date) => {
      clock = d;
    },
  };
}

const titles = () =>
  within(screen.getByRole("list", { name: "Most relevant notes" }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector(".mini-title")?.textContent);

afterEach(() => {
  vi.useRealTimers();
});

describe("MiniWindow", () => {
  it("lists the five most relevant open notes, overdue first", async () => {
    setup([
      note("a"),
      note("b", { due: inHours(-1), due_confidence: "exact" }),
      note("c", { urgency: 3 }),
      note("d", { due: inHours(2), due_confidence: "exact" }),
      note("e", { status: "done" }),
      note("f"),
      note("g", { urgency: 1 }),
    ]);
    await waitFor(() =>
      expect(titles()).toEqual(["Title b", "Title d", "Title c", "Title a", "Title f"]),
    );
    expect(screen.getByText(/^Overdue · /)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "High urgency" })).toBeInTheDocument();
  });

  it("shows a day without a time as Today in yellow, not overdue", async () => {
    // NOW is 10:00 in Los Angeles; the day was stored at 9:00.
    setup([note("a", { due: inHours(-1), due_confidence: "fuzzy" })]);
    const label = await screen.findByText("Today");
    expect(label.closest(".mini-meta")).toHaveClass("is-today");
    expect(screen.queryByText(/^Overdue/)).not.toBeInTheDocument();
  });

  it("shows an empty state", async () => {
    setup([note("a", { status: "done" })]);
    expect(await screen.findByText("All clear.")).toBeInTheDocument();
  });

  it("ticks a note done, keeps it a moment, then lets it go", async () => {
    const user = userEvent.setup();
    const { setStatus } = setup([note("a"), note("b", { urgency: 3 })]);
    await waitFor(() => expect(titles()).toEqual(["Title b", "Title a"]));
    await user.click(screen.getAllByRole("checkbox", { name: "Mark done" })[0] as HTMLElement);
    expect(setStatus).toHaveBeenCalledWith("b", "done");
    // Still there, ticked, in its place.
    expect(titles()).toEqual(["Title b", "Title a"]);
    await waitFor(() => expect(titles()).toEqual(["Title a"]), {
      timeout: MINI_TICK_MS + 1000,
    });
  });

  it("snoozes a note for an hour, which sinks it and shows until when", async () => {
    const user = userEvent.setup();
    let current = [note("a"), note("b", { urgency: 3 })];
    const snooze = vi.fn(async (id: string, until: string) => {
      current = current.map((n) => (n.id === id ? { ...n, snoozed_until: until } : n));
    });
    setup(current, { snooze, loadNotes: async () => current });
    await waitFor(() => expect(titles()).toEqual(["Title b", "Title a"]));
    await user.click(screen.getByRole("button", { name: "Snooze Title b for an hour" }));
    expect(snooze).toHaveBeenCalledWith("b", inHours(1));
    await waitFor(() => expect(titles()).toEqual(["Title a", "Title b"]));
    expect(screen.getByText("Snoozed · 11:00 AM")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Snooze Title b/ })).not.toBeInTheDocument();
  });

  it("shows a snoozed note's due date next to its wake time", async () => {
    setup([
      note("a", {
        due: "2099-12-18T17:00:00.000Z",
        due_confidence: "fuzzy",
        snoozed_until: inHours(1),
      }),
    ]);
    expect(await screen.findByText(/^Snoozed · 11:00 AM · .*Dec 18$/)).toBeInTheDocument();
  });

  it("reloads when shown and when notes change, and expands back", async () => {
    const user = userEvent.setup();
    const { loadNotes, replace, show, expand } = setup([note("a")]);
    await screen.findByText("Title a");
    replace([note("a"), note("z", { urgency: 3 })]);
    await waitFor(() => expect(titles()).toEqual(["Title z", "Title a"]));
    const calls = loadNotes.mock.calls.length;
    show();
    await waitFor(() => expect(loadNotes.mock.calls.length).toBe(calls + 1));
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(expand).toHaveBeenCalledOnce();
  });

  it("re-ranks when the next deadline passes, without polling", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { setClock, loadNotes } = setup([
      note("high", { urgency: 3 }),
      note("soon", { due: inHours(40), due_confidence: "exact" }),
    ]);
    await vi.waitFor(() => expect(titles()).toEqual(["Title high", "Title soon"]));
    const loads = loadNotes.mock.calls.length;
    setClock(new Date(NOW.getTime() + 40 * 3_600_000 + 1000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40 * 3_600_000 + 100);
    });
    expect(titles()).toEqual(["Title soon", "Title high"]);
    expect(screen.getByText(/^Overdue · /)).toBeInTheDocument();
    // Redrawn from the clock alone: no extra loads.
    expect(loadNotes.mock.calls.length).toBe(loads);
  });

  describe("threads", () => {
    beforeAll(() => {
      Element.prototype.scrollIntoView = vi.fn();
    });

    const thread = (body: string): Thread => ({
      note_id: "a",
      body,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      prompted_at: null,
    });

    it("opens a note's thread to step through, tick and leave", async () => {
      const user = userEvent.setup();
      const saveThread = vi.fn(async (_id: string, body: string) => body);
      setup([note("a", { title: "Meeting with Sam" }), note("b")], {
        loadThreads: async () => [thread("# Questions\n- budget?\n- [ ] timeline\n# Notes\n-")],
        saveThread,
      });
      await user.click(
        await screen.findByRole("button", { name: "Open the notes page of Meeting with Sam" }),
      );
      const list = screen.getByRole("list", { name: "Thread" });
      const current = () => list.querySelector('[aria-current="true"]')?.textContent;
      expect(current()).toBe("budget?");
      await user.keyboard("{ArrowDown}");
      expect(current()).toBe("timeline");
      await user.keyboard(" ");
      expect(saveThread).toHaveBeenCalledWith(
        "a",
        "# Questions\n- budget?\n- [x] timeline\n# Notes\n-",
        "# Questions\n- budget?\n- [ ] timeline\n# Notes\n-",
      );
      await user.keyboard("{Escape}");
      expect(screen.getByRole("list", { name: "Most relevant notes" })).toBeInTheDocument();
    });

    it("shows no thread button for notes without one", async () => {
      setup([note("a")], { loadThreads: async () => [thread("# Agenda\n-")] });
      await screen.findByText("Title a");
      expect(screen.queryByRole("button", { name: /Open the notes page/ })).not.toBeInTheDocument();
    });
  });
});
