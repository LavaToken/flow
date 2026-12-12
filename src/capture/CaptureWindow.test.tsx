import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CaptureWindow } from "./CaptureWindow";

function setup(save = vi.fn().mockResolvedValue(undefined)) {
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
    await userEvent.type(input, "  email Prof Lee {Enter}");
    expect(save).toHaveBeenCalledWith("email Prof Lee");
    await waitFor(() => expect(hide).toHaveBeenCalledOnce());
    expect(input).toHaveValue("");
  });

  it("Enter on empty input does nothing", async () => {
    const { save, hide, input } = setup();
    await userEvent.type(input, "   {Enter}");
    expect(save).not.toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
  });

  it("Escape hides without saving and clears the draft", async () => {
    const { save, hide, input } = setup();
    await userEvent.type(input, "never mind{Escape}");
    expect(save).not.toHaveBeenCalled();
    expect(hide).toHaveBeenCalledOnce();
    expect(input).toHaveValue("");
  });

  it("keeps the text and stays open when saving fails", async () => {
    const { hide, input } = setup(vi.fn().mockRejectedValue(new Error("disk full")));
    await userEvent.type(input, "important{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved: disk full");
    expect(input).toHaveValue("important");
    expect(hide).not.toHaveBeenCalled();
  });
});
