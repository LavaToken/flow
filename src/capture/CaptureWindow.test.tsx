import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { readText } from "../llm/title";
import { CaptureWindow } from "./CaptureWindow";

function setup(save: (text: string) => Promise<unknown> = vi.fn().mockResolvedValue(undefined)) {
  const hide = vi.fn();
  let shown: () => void = () => {};
  const onShown = (cb: () => void) => {
    shown = cb;
    return () => {};
  };
  render(<CaptureWindow save={save} hide={hide} onShown={onShown} />);
  return { save, hide, input: screen.getByRole("textbox"), show: () => shown() };
}

describe("CaptureWindow", () => {
  it("focuses the input on mount", () => {
    const { input } = setup();
    expect(input).toHaveFocus();
  });

  it("refocuses the input when the window is shown again", () => {
    const { input, show } = setup();
    input.blur();
    show();
    expect(input).toHaveFocus();
  });

  it("Enter saves the trimmed text, clears the box, then hides", async () => {
    const { save, hide, input } = setup();
    await userEvent.type(input, "  email Prof Okafor {Enter}");
    expect(save).toHaveBeenCalledWith("email Prof Okafor");
    await waitFor(() => expect(hide).toHaveBeenCalledOnce());
    expect(input).toHaveValue("");
  });

  it("plays the sent animation after saving, then clears and hides", async () => {
    const { save, hide, input } = setup();
    const bar = input.closest(".capture");
    await userEvent.type(input, "call mom");
    expect(bar).toHaveClass("has-text");
    await userEvent.keyboard("{Enter}");
    // Saved at once; the text stays (read-only) while it lifts away.
    expect(save).toHaveBeenCalledWith("call mom");
    expect(bar).toHaveClass("is-sent");
    expect(input).toHaveAttribute("readonly");
    expect(hide).not.toHaveBeenCalled();
    await waitFor(() => expect(hide).toHaveBeenCalledOnce());
    expect(bar).not.toHaveClass("is-sent");
    expect(input).toHaveValue("");
  });

  it("Enter on empty input does nothing", async () => {
    const { save, hide, input } = setup();
    await userEvent.type(input, "   {Enter}");
    expect(save).not.toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
  });

  it("Escape hides without saving and keeps the draft, selected next time", async () => {
    const { save, hide, input, show } = setup();
    await userEvent.type(input, "never mind{Escape}");
    expect(save).not.toHaveBeenCalled();
    expect(hide).toHaveBeenCalledOnce();
    expect(input).toHaveValue("never mind");
    show();
    await userEvent.keyboard("call mom");
    expect(input).toHaveValue("call mom");
  });

  it("keeps what is typed while a note is saving, and stays open", async () => {
    let saved: () => void = () => {};
    const save = vi.fn(() => new Promise<void>((resolve) => (saved = resolve)));
    const { hide, input } = setup(save);
    await userEvent.type(input, "call mom{Enter} buy milk");
    await act(async () => saved());
    expect(save).toHaveBeenCalledWith("call mom");
    expect(input).toHaveValue("buy milk");
    expect(hide).not.toHaveBeenCalled();
  });

  it("doesn't save on the Enter that accepts a word from an input method", () => {
    const { save, input } = setup();
    fireEvent.change(input, { target: { value: "会議" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(save).not.toHaveBeenCalled();
  });

  it("shows the date it understands while typing", async () => {
    // Shown in this computer's zone, so read in it too.
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    render(
      <CaptureWindow
        save={vi.fn()}
        hide={vi.fn()}
        onShown={() => () => {}}
        readWhen={async (text) => readText(text, new Date(), timeZone)}
      />,
    );
    const input = screen.getByRole("textbox");
    await userEvent.type(input, "homework tomorrow 9am, remind me at 7am");
    expect(await screen.findByText(/^Tomorrow .*, reminder /)).toBeInTheDocument();
    await userEvent.clear(input);
    expect(screen.queryByText(/^Tomorrow/)).not.toBeInTheDocument();
  });

  it("keeps the text and stays open when saving fails", async () => {
    const { hide, input } = setup(vi.fn().mockRejectedValue(new Error("disk full")));
    await userEvent.type(input, "important{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved: disk full");
    expect(input).toHaveValue("important");
    expect(hide).not.toHaveBeenCalled();
    expect(input.closest(".capture")).toHaveClass("is-error");
    expect(input).not.toHaveAttribute("readonly");
  });

  it("says when the text will go to a reminder's thread", async () => {
    const hide = vi.fn();
    const threadTarget = vi.fn(async (text: string) =>
      text.startsWith("for Sam meeting:") ? "Meeting with Sam" : null,
    );
    render(
      <CaptureWindow
        save={vi.fn().mockResolvedValue(undefined)}
        hide={hide}
        onShown={() => () => {}}
        threadTarget={threadTarget}
      />,
    );
    await userEvent.type(screen.getByRole("textbox"), "for Sam meeting: ask about budget");
    expect(await screen.findByText("↳ Meeting with Sam")).toBeInTheDocument();
  });
});
