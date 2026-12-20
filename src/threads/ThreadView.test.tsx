import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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
  const save = vi.fn<(body: string) => Promise<void>>(async () => {});
  const onToggleLinked = vi.fn();
  const view = render(
    <ThreadView
      note={note(title)}
      thread={undefined}
      save={save}
      statusOf={() => null}
      onToggleLinked={onToggleLinked}
      onError={vi.fn()}
      tz="America/Los_Angeles"
      now={() => NOW}
      {...props}
    />,
  );
  const lines = () => screen.getAllByRole<HTMLTextAreaElement>("textbox");
  return { ...view, save, onToggleLinked, lines };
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
    expect(save).toHaveBeenLastCalledWith("hello\n- oat milk\n- eggs");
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
    expect(save).toHaveBeenLastCalledWith("x\n- [x] bring bags");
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
    expect(save).toHaveBeenLastCalledWith("- [ ] send deck friday please <!-- flow:r1 -->\n- next");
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
});
