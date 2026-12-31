/**
 * Global capture hotkeys as Tauri accelerators ("CmdOrCtrl+Shift+Space"):
 * building one from a key press, and showing one to the user.
 */

export const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

/** Matches `DEFAULT_SHORTCUT` in src-tauri/src/capture.rs. */
export const DEFAULT_HOTKEY = "CmdOrCtrl+Shift+Space";

type KeyPress = Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

const MODIFIER_CODES = /^(Meta|OS|Control|Alt|Shift|CapsLock|Fn)/;

/**
 * The accelerator for a key press, or null while only modifiers are held or
 * the combination would steal ordinary typing (no Cmd/Ctrl/Alt, except F-keys).
 * Uses `code`, the physical key, which is what the global-shortcut parser reads.
 */
export function acceleratorFromKeyPress(event: KeyPress, mac = isMac): string | null {
  const { code } = event;
  if (!code || MODIFIER_CODES.test(code)) return null;
  const parts: string[] = [];
  if (mac) {
    if (event.metaKey) parts.push("CmdOrCtrl");
    if (event.ctrlKey) parts.push("Ctrl");
  } else {
    if (event.ctrlKey) parts.push("CmdOrCtrl");
    if (event.metaKey) parts.push("Super");
  }
  if (event.altKey) parts.push("Alt");
  const hasModifier = parts.length > 0;
  if (event.shiftKey) parts.push("Shift");
  if (!hasModifier && !/^F\d+$/.test(code)) return null;
  return [...parts, code].join("+");
}

const MAC_SYMBOLS: Record<string, string> = {
  CMDORCTRL: "⌘",
  CMDORCONTROL: "⌘",
  COMMANDORCONTROL: "⌘",
  COMMANDORCTRL: "⌘",
  CMD: "⌘",
  COMMAND: "⌘",
  SUPER: "⌘",
  CTRL: "⌃",
  CONTROL: "⌃",
  ALT: "⌥",
  OPTION: "⌥",
  SHIFT: "⇧",
};

const OTHER_NAMES: Record<string, string> = {
  CMDORCTRL: "Ctrl",
  CMDORCONTROL: "Ctrl",
  COMMANDORCONTROL: "Ctrl",
  COMMANDORCTRL: "Ctrl",
  CONTROL: "Ctrl",
  CTRL: "Ctrl",
  SUPER: "Super",
  CMD: "Super",
  COMMAND: "Super",
  ALT: "Alt",
  OPTION: "Alt",
  SHIFT: "Shift",
};

const KEY_NAMES: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Backquote: "`",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Equal: "=",
  Minus: "-",
  Period: ".",
  Quote: "'",
  Semicolon: ";",
  Slash: "/",
};

function keyName(key: string): string {
  const named = KEY_NAMES[key];
  if (named) return named;
  const match = /^(?:Key|Digit)(.)$/.exec(key);
  if (match?.[1]) return match[1];
  return key.length === 1 ? key.toUpperCase() : key;
}

/** "CmdOrCtrl+Shift+Space" → "⌘ ⇧ Space" on macOS, "Ctrl+Shift+Space" elsewhere. */
export function formatHotkey(accelerator: string, mac = isMac): string {
  const parts = accelerator.split("+").map((p) => p.trim());
  const key = parts.pop() ?? "";
  const names = mac ? MAC_SYMBOLS : OTHER_NAMES;
  const mods = parts.map((m) => names[m.toUpperCase()] ?? m);
  return mac ? [...mods, keyName(key)].join(" ") : [...mods, keyName(key)].join("+");
}
