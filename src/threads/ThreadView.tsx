import { useCallback, useEffect, useRef, useState } from "react";
import type { Note } from "../domain/note";
import type { Thread } from "../domain/thread";
import { parseBody, serializeBlocks, type Block } from "./blocks";
import { notesSpot } from "./editing";
import { reconcileLinks, wantsReminder } from "./links";
import { ThreadEditor, type Focus } from "./ThreadEditor";
import { NOTES_HEADING, templateFor } from "./templates";

/** How long after the last keystroke a thread is saved (ms). Closing saves at once. */
export const THREAD_SAVE_MS = 400;

export interface ThreadViewProps {
  note: Note;
  /** The saved thread, if there is one yet. */
  thread: Thread | undefined;
  /** Saves the body (debounced while typing, at once on close). */
  save: (body: string) => Promise<void>;
  /** A linked checkbox's reminder status, or null when it is gone. */
  statusOf: (id: string) => "open" | "done" | null;
  onToggleLinked: (id: string, done: boolean) => void;
  /** Makes a reminder from a checkbox line; resolves to its id. Without it checkboxes stay plain. */
  createReminder?: (text: string) => Promise<string>;
  /** Open with the caret under the "Notes" heading (the "Add notes?" prompt). */
  focusNotes?: boolean;
  onError: (message: string) => void;
  tz: string;
  now?: () => Date;
}

const defaultNow = () => new Date();

function initialBlocks(note: Note, thread: Thread | undefined): Block[] {
  const body = thread && thread.body.trim() !== "" ? thread.body : templateFor(note);
  return parseBody(body);
}

/**
 * The editor for one reminder's thread. Starts from the saved body, or a
 * template picked from the reminder when there is none. Saves as you type
 * (an untouched template is never saved, so opening a thread leaves no trace).
 * A checkbox that names a date becomes a reminder when the caret leaves it.
 */
export function ThreadView({
  note,
  thread,
  save,
  statusOf,
  onToggleLinked,
  createReminder,
  focusNotes = false,
  onError,
  tz,
  now = defaultNow,
}: ThreadViewProps) {
  const [state] = useState(() => {
    const blocks = reconcileLinks(initialBlocks(note, thread), statusOf);
    if (!focusNotes) {
      const first = blocks.find((b) => b.kind !== "heading" && b.text === "") ?? blocks[0];
      return { blocks, focus: first ? { key: first.key, caret: first.text.length } : null };
    }
    const spot = notesSpot(blocks, NOTES_HEADING);
    const target = spot.blocks[spot.focus.index];
    return { blocks: spot.blocks, focus: target ? { key: target.key, caret: 0 } : null };
  });
  const [blocks, setBlocksState] = useState<Block[]>(state.blocks);
  const blocksRef = useRef(blocks);
  const [focus, setFocus] = useState<Focus | null>(state.focus);
  // What's on disk, as far as this page knows: an untouched page is never saved.
  const savedRef = useRef(serializeBlocks(state.blocks));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    saveRef.current = save;
    onErrorRef.current = onError;
  });

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const body = serializeBlocks(blocksRef.current);
    if (body === savedRef.current) return;
    savedRef.current = body;
    saveRef.current(body).catch((err: unknown) => {
      onErrorRef.current(
        `Couldn't save the thread: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }, []);

  /** Lines typed in since the page opened: only these can still become reminders on close. */
  const edited = useRef(new Set<string>());
  const setBlocks = useCallback(
    (next: Block[]) => {
      const before = new Map(blocksRef.current.map((b) => [b.key, b]));
      for (const b of next) {
        const old = before.get(b.key);
        if (!old || old.text !== b.text || old.kind !== b.kind) edited.current.add(b.key);
      }
      blocksRef.current = next;
      setBlocksState(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, THREAD_SAVE_MS);
    },
    [flush],
  );

  const mounted = useRef(true);
  const linking = useRef(new Set<string>());
  const createRef = useRef(createReminder);
  const clock = useRef(now);
  useEffect(() => {
    createRef.current = createReminder;
    clock.current = now;
  });

  /** Makes a reminder from the checkbox `key` if it names a date, and links it. */
  const link = useCallback(
    (key: string) => {
      const create = createRef.current;
      const b = blocksRef.current.find((x) => x.key === key);
      if (!create || !b || linking.current.has(key) || !wantsReminder(b, clock.current(), tz)) {
        return;
      }
      linking.current.add(key);
      create(b.text.trim()).then(
        (id) => {
          const next = blocksRef.current.map((x) => (x.key === key ? { ...x, link: id } : x));
          blocksRef.current = next;
          if (mounted.current) setBlocksState(next);
          flush();
        },
        (err: unknown) => {
          linking.current.delete(key);
          onErrorRef.current(
            `Couldn't make a reminder: ${err instanceof Error ? err.message : String(err)}`,
          );
        },
      );
    },
    [tz, flush],
  );

  // Closing (unmount) saves anything typed, and links a checkbox the caret was still on.
  useEffect(() => {
    mounted.current = true;
    const typedIn = edited.current;
    return () => {
      mounted.current = false;
      flush();
      for (const key of typedIn) link(key);
    };
  }, [flush, link]);

  return (
    <ThreadEditor
      blocks={blocks}
      onChange={setBlocks}
      focus={focus}
      onFocusChange={setFocus}
      statusOf={statusOf}
      onToggleLinked={onToggleLinked}
      onLeaveLine={link}
      label="Thread"
    />
  );
}
