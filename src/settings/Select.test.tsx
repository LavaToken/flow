import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Select } from "./Select";

const OPTIONS = [
  { value: "a", label: "Alpha", detail: "first" },
  { value: "b", label: "Beta" },
  { value: "c", label: "Gamma" },
] as const;

function Harness({ onChange }: { onChange: (v: string) => void }) {
  const [value, setValue] = useState<"a" | "b" | "c">("a");
  return (
    <div>
      <span id="lbl">Letter</span>
      <Select
        labelledBy="lbl"
        value={value}
        options={OPTIONS}
        onChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      />
      <p>outside</p>
    </div>
  );
}

describe("Select", () => {
  it("opens on click, marks the current option and picks with a click", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const box = screen.getByRole("combobox", { name: "Letter" });
    expect(box).toHaveTextContent("Alpha");
    expect(box).toHaveAttribute("aria-expanded", "false");

    await user.click(box);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Alpha/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("first")).toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: "Gamma" }));
    expect(onChange).toHaveBeenCalledWith("c");
    expect(box).toHaveTextContent("Gamma");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(box).toHaveFocus();
  });

  it("works from the keyboard, and Escape closes without bubbling", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    render(<Harness onChange={onChange} />);
    screen.getByRole("combobox").focus();

    await user.keyboard("{ArrowDown}");
    const box = screen.getByRole("combobox");
    expect(box).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledWith("b");

    await user.keyboard(" ");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(outer.mock.calls.some(([e]) => (e as KeyboardEvent).key === "Escape")).toBe(false);
    window.removeEventListener("keydown", outer);
  });

  it("closes on a click outside", async () => {
    const user = userEvent.setup();
    render(<Harness onChange={vi.fn()} />);
    await user.click(screen.getByRole("combobox"));
    fireEvent.pointerDown(screen.getByText("outside"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
