// @vitest-environment node
import { describe, expect, it } from "vitest";
import { acceleratorFromKeyPress, formatHotkey } from "./hotkey";

const press = (
  code: string,
  mods: Partial<Record<"meta" | "ctrl" | "alt" | "shift", boolean>>,
) => ({
  code,
  metaKey: mods.meta ?? false,
  ctrlKey: mods.ctrl ?? false,
  altKey: mods.alt ?? false,
  shiftKey: mods.shift ?? false,
});

describe("acceleratorFromKeyPress", () => {
  it("maps Cmd on macOS and Ctrl elsewhere to CmdOrCtrl", () => {
    expect(acceleratorFromKeyPress(press("Space", { meta: true, shift: true }), true)).toBe(
      "CmdOrCtrl+Shift+Space",
    );
    expect(acceleratorFromKeyPress(press("KeyN", { ctrl: true, alt: true }), false)).toBe(
      "CmdOrCtrl+Alt+KeyN",
    );
    expect(acceleratorFromKeyPress(press("KeyN", { ctrl: true }), true)).toBe("Ctrl+KeyN");
  });

  it("waits while only modifiers are held", () => {
    expect(
      acceleratorFromKeyPress(press("ShiftLeft", { shift: true, meta: true }), true),
    ).toBeNull();
    expect(acceleratorFromKeyPress(press("MetaRight", { meta: true }), true)).toBeNull();
  });

  it("refuses shortcuts that would steal typing, but allows F-keys", () => {
    expect(acceleratorFromKeyPress(press("KeyA", {}), true)).toBeNull();
    expect(acceleratorFromKeyPress(press("KeyA", { shift: true }), true)).toBeNull();
    expect(acceleratorFromKeyPress(press("F13", {}), true)).toBe("F13");
  });
});

describe("formatHotkey", () => {
  it("shows symbols on macOS and names elsewhere", () => {
    expect(formatHotkey("CmdOrCtrl+Shift+Space", true)).toBe("⌘ ⇧ Space");
    expect(formatHotkey("CmdOrCtrl+Shift+Space", false)).toBe("Ctrl+Shift+Space");
    expect(formatHotkey("CmdOrCtrl+Alt+KeyN", true)).toBe("⌘ ⌥ N");
    expect(formatHotkey("Ctrl+Digit1", false)).toBe("Ctrl+1");
    expect(formatHotkey("Alt+Period", true)).toBe("⌥ .");
  });
});
