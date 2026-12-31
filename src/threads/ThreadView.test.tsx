import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mergeLines } from "../domain/mergeLines";
import type { Note } from "../domain/note";
import type { Thread } from "../domain/thread";
import { ThreadView, type ThreadViewProps } from "./ThreadView";

const NOW = new Date("2026-12-18T22:00:00.000Z");

function note(title: string): Note {
  return {
    id: "n1",
    raw_text: title,
    title,
    domain: "career",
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
  };
}

function thread(body: string): Thread {
  return {
    note_id: "n1",
    body,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    prompted_at: null,
  };
}

function setup(title: string, props: Partial<ThreadViewProps> = {}) {
  const save = vi.fn<(body: string, base: string) => Promise<string>>(async (body) => body);
  const onToggleLinked = vi.fn();
  const all: ThreadViewProps = {
    note: note(title),
    thread: undefined,
    save,
    statusOf: () => null,
    onToggleLinked,
    onError: vi.fn(),
    tz: "America/Los_Angeles",
    now: () => NOW,
    ...props,
  };
  const view = render(<ThreadView {...all} />);
  const lines = () => screen.getAllByRole<HTMLTextAreaElement>("textbox");
  return { ...view, props: all, save, onToggleLinked, lines };
}

describe("ThreadView", () => {
  it("starts a meeting's thread from the meeting template, caret in the first empty line", () => {
    const { lines } = setup("Meeting with Sam Tuesday 3pm");
    expect(
      screen
        .getAllByRole("textbox", { name: "Heading" })
        .map((h) => (h as HTMLTextAreaElement).value),
    ).toEqual(["Agenda", "Questions", "Notes"]);
    expect(document.activeElement).toBe(lines()[1]);
  });

  it("never saves a template nobody touched", () => {
    const { save, unmount } = setup("Meeting with Sam");
    unmount();
    expect(save).not.toHaveBeenCalled();
  });

  it("turns '- ' into a bullet and carries it on with Enter", async () => {
    const user = userEvent.setup();
    const { save, lines, unmount } = setup("buy milk", { thread: thread("hello") });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End}{Enter}- oat milk{Enter}eggs");
    unmount();
    expect(save).toHaveBeenLastCalledWith("hello\n- oat milk\n- eggs", expect.any(String));
  });

  it("makes '[] ' a checkbox, ticked with ⌘Enter", async () => {
    const user = userEvent.setup();
    const { save, lines, unmount } = setup("buy milk", { thread: thread("x") });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End}{Enter}[[] bring bags");
    expect(screen.getByRole("checkbox", { name: "Tick bring bags" })).toBeInTheDocument();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(screen.getByRole("checkbox", { name: "Untick bring bags" })).toBeInTheDocument();
    unmount();
    expect(save).toHaveBeenLastCalledWith("x\n- [x] bring bags", expect.any(String));
  });

  it("makes a checkbox with a date its own reminder when the caret leaves it", async () => {
    const user = userEvent.setup();
    const createReminder = vi.fn(async () => "r1");
    const { save, lines, unmount } = setup("Meeting with Sam", {
      thread: thread("- [ ] send deck friday\n- next"),
      createReminder,
    });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End} please");
    await user.click(lines()[1] as HTMLTextAreaElement);
    await waitFor(() => expect(createReminder).toHaveBeenCalledWith("send deck friday please"));
    expect(await screen.findByRole("img", { name: "Also a reminder" })).toBeInTheDocument();
    unmount();
    expect(save).toHaveBeenLastCalledWith(
      "- [ ] send deck friday please <!-- flow:r1 -->\n- next",
      expect.any(String),
    );
  });

  it("leaves a dateless checkbox as a checklist item", async () => {
    const user = userEvent.setup();
    const createReminder = vi.fn(async () => "r1");
    const { lines } = setup("Meeting", {
      thread: thread("- [ ] bring laptop\n- next"),
      createReminder,
    });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End}!");
    await user.click(lines()[1] as HTMLTextAreaElement);
    await act(async () => {});
    expect(createReminder).not.toHaveBeenCalled();
  });

  it("ticks the reminder behind a linked checkbox", async () => {
    const user = userEvent.setup();
    const { onToggleLinked } = setup("Meeting", {
      thread: thread("- [ ] deck fri <!-- flow:r1 -->"),
      statusOf: () => "open",
    });
    await user.click(screen.getByRole("checkbox", { name: "Tick deck fri" }));
    expect(onToggleLinked).toHaveBeenCalledWith("r1", true);
  });

  it("opens at the Notes heading for the 'Add notes?' prompt", () => {
    const { lines } = setup("Meeting with Sam", {
      thread: thread("# Agenda\n- budget\n# Notes\n- first"),
      focusNotes: true,
    });
    const all = lines();
    expect(document.activeElement).toBe(all[all.length - 1]);
    expect(all[all.length - 1]?.value).toBe("");
  });

  it("shows a line added elsewhere, keeping what is being typed and the caret", async () => {
    const user = userEvent.setup();
    let db = "- budget";
    const save = vi.fn(async (body: string, base: string) => {
      if (body !== base) db = mergeLines(base, body, db);
      return db;
    });
    const { lines, unmount, rerender, props } = setup("Meeting with Sam", {
      thread: thread(db),
      save,
    });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End} 2027");
    // The capture bar files a line in this thread.
    db = `${db}\n- travel`;
    rerender(<ThreadView {...props} thread={thread(db)} />);
    await waitFor(() => expect(lines().map((l) => l.value)).toEqual(["budget 2027", "travel"]));
    await user.keyboard("!");
    expect(lines()[0]).toHaveValue("budget 2027!");
    unmount();
    await waitFor(() => expect(db).toBe("- budget 2027!\n- travel"));
  });

  it("tries again after a save that failed", async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    const save = vi
      .fn(async (body: string) => body)
      .mockRejectedValueOnce(new Error("database is locked"));
    const { lines, unmount } = setup("buy milk", { thread: thread("x"), save, onError });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End}y");
    await waitFor(() => expect(onError).toHaveBeenCalled());
    unmount();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("xy", "x");
  });

  it("tells the reminder when its checkbox is reworded", async () => {
    const user = userEvent.setup();
    const rewordReminder = vi.fn(async () => {});
    const { lines } = setup("Meeting", {
      thread: thread("- [ ] deck fri <!-- flow:r1 -->\n- next"),
      statusOf: () => "open",
      createReminder: vi.fn(async () => "r2"),
      rewordReminder,
    });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.click(lines()[1] as HTMLTextAreaElement);
    expect(rewordReminder).not.toHaveBeenCalled();
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End}{Backspace}{Backspace}{Backspace}monday");
    await user.click(lines()[1] as HTMLTextAreaElement);
    expect(rewordReminder).toHaveBeenCalledExactlyOnceWith("r1", "deck fri", "deck monday");
  });

  it("makes Shift+Enter a new line of its own, and Enter replace a selection", async () => {
    const user = userEvent.setup();
    const { lines } = setup("Meeting", {
      thread: thread("- [ ] deck fri <!-- flow:r1 -->\n- old milk"),
      statusOf: () => "open",
    });
    await user.click(lines()[0] as HTMLTextAreaElement);
    await user.keyboard("{End}{Shift>}{Enter}{/Shift}more");
    expect(lines().map((l) => l.value)).toEqual(["deck fri", "more", "old milk"]);
    await user.click(lines()[2] as HTMLTextAreaElement);
    lines()[2]?.setSelectionRange(0, 4);
    await user.keyboard("{Enter}");
    expect(lines().map((l) => l.value)).toEqual(["deck fri", "more", "", "milk"]);
  });
});
