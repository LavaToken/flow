/** Whether notes can be sorted right now. The capture window knows; the main window shows it. */
export interface ModelStatus {
  /** `none`: no model is set up or found. `down`: the one set up isn't answering. */
  state: "ready" | "none" | "down";
  /** Why there is no model, when there is none. */
  problem: string | null;
  /** Note id → why it couldn't be sorted (this run only). */
  failures: Record<string, string>;
}

/** What went wrong with a note, in words for the list. `reason` is the model's or network's error. */
export function describeFailure(reason: string | undefined): string {
  if (reason === undefined) return "The model couldn't sort this note.";
  if (/invalid after|not valid json/i.test(reason)) {
    return "The model's answer didn't make sense.";
  }
  if (/fetch|network|econn|refused|timed? ?out|load failed|abort/i.test(reason)) {
    return "The model couldn't be reached.";
  }
  return `The model couldn't sort this note: ${reason}`;
}
