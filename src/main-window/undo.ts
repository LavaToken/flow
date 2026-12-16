import { useCallback, useEffect, useRef, useState } from "react";

/** One action the user can take back. */
export interface UndoEntry {
  /** What happened, e.g. "Marked “Lab report” done". Shown in the toast. */
  label: string;
  undo: () => Promise<void>;
}

/** How long the toast for the last action stays (ms). ⌘Z works after it goes. */
export const UNDO_TOAST_MS = 5000;
/** Most actions remembered. */
export const UNDO_LIMIT = 20;

/** Last in, first out, capped at `limit` (the oldest is forgotten). */
export class UndoStack {
  private entries: UndoEntry[] = [];
  constructor(private readonly limit = UNDO_LIMIT) {}

  push(entry: UndoEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.limit) this.entries.shift();
  }

  pop(): UndoEntry | undefined {
    return this.entries.pop();
  }

  /** Forgets `entry` (its action can no longer be undone). */
  remove(entry: UndoEntry): void {
    this.entries = this.entries.filter((e) => e !== entry);
  }

  get size(): number {
    return this.entries.length;
  }
}

export interface Undo {
  /** The entry the toast shows, or null once it has timed out or been used. */
  toast: UndoEntry | null;
  /** Remembers `entry`. `quiet`: no toast (⌘Z still takes it back). */
  push: (entry: UndoEntry, options?: { quiet?: boolean }) => void;
  /** Takes back the latest action, if any. */
  undo: () => Promise<void>;
  /** Forgets `entry`, e.g. once a delayed delete has run. */
  forget: (entry: UndoEntry) => void;
  dismiss: () => void;
}

/** An undo stack with a toast for the latest action. `onError` gets failures. */
export function useUndo(onError: (err: unknown) => void): Undo {
  const stack = useRef(new UndoStack());
  const [toast, setToast] = useState<UndoEntry | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const dismiss = useCallback(() => {
    clearTimeout(timer.current);
    setToast(null);
  }, []);

  const push = useCallback((entry: UndoEntry, options: { quiet?: boolean } = {}) => {
    stack.current.push(entry);
    clearTimeout(timer.current);
    if (options.quiet) {
      setToast(null);
      return;
    }
    setToast(entry);
    timer.current = setTimeout(() => setToast(null), UNDO_TOAST_MS);
  }, []);

  const forget = useCallback((entry: UndoEntry) => {
    stack.current.remove(entry);
    setToast((current) => (current === entry ? null : current));
  }, []);

  const undo = useCallback(async () => {
    const entry = stack.current.pop();
    dismiss();
    if (!entry) return;
    try {
      await entry.undo();
    } catch (err) {
      onError(err);
    }
  }, [dismiss, onError]);

  return { toast, push, undo, forget, dismiss };
}
