import { useCallback, useEffect, useRef, useState } from "react";
import type { Note } from "../domain/note";
import type { Thread } from "../domain/thread";
import { mergeLines } from "../domain/mergeLines";
import { adoptBody, parseBody, serializeBlocks, type Block } from "./blocks";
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
  /**
   * Saves the body (debounced while typing, at once on close). `base` is the saved
   * body the edits started from. Resolves to what is saved now, which also has lines
   * that came in elsewhere. With `body` equal to `base` it only reads.
   */
  save: (body: string, base: string) => Promise<string>;
  /** A linked checkbox's reminder status, or null when it is gone. */
  statusOf: (id: string) => "open" | "done" | null;
  onToggleLinked: (id: string, done: boolean) => void;
  /** Makes a reminder from a checkbox line; resolves to its id. Without it checkboxes stay plain. */
  createReminder?: (text: string) => Promise<string>;
  /** The words of a linked checkbox changed: its reminder follows. */
  rewordReminder?: (id: string, before: string, after: string) => Promise<void>;
  /** Open with the caret under the "Notes" heading (the "Add notes?" prompt). */
  focusNotes?: boolean;
  onError: (message: string) => void;
  tz: string;
  now?: () => Date;
}

const defaultNow = () => new Date();

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The editor for one reminder's thread. Starts from the saved body, or a
 * template picked from the reminder when there is none. Saves as you type
 * (an untouched template is never saved, so opening a thread leaves no trace).
 * Lines added to the thread elsewhere (the capture bar, the crop-out window) show
 * up here and are merged with what is being typed. A checkbox that names a date
 * becomes a reminder when the caret leaves it.
 */
export function ThreadView({
  note,
  thread,
  save,
  statusOf,
  onToggleLinked,
  createReminder,
  rewordReminder,
  focusNotes = false,
  onError,
  tz,
  now = defaultNow,
}: ThreadViewProps) {
  const [state] = useState(() => {
    const body = thread && thread.body.trim() !== "" ? thread.body : templateFor(note);
    const blocks = reconcileLinks(parseBody(body), statusOf);
    if (!focusNotes) {
      const first = blocks.find((b) => b.kind !== "heading" && b.text === "") ?? blocks[0];
      return { body, blocks, focus: first ? { key: first.key, caret: first.text.length } : null };
    }
    const spot = notesSpot(blocks, NOTES_HEADING);
    const target = spot.blocks[spot.focus.index];
    return { body, blocks: spot.blocks, focus: target ? { key: target.key, caret: 0 } : null };
  });
  const [blocks, setBlocksState] = useState<Block[]>(state.blocks);
  const blocksRef = useRef(blocks);
  const [focus, setFocus] = useState<Focus | null>(state.focus);
  // The saved body this page is based on, and the page as it was then: an untouched
  // page is never saved.
  const baseRef = useRef(state.body);
  const savedRef = useRef(serializeBlocks(state.blocks));
  /** Each linked checkbox's words as its reminder knows them, by line. */
  const linkedText = useRef(new Map<string, string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    saveRef.current = save;
    onErrorRef.current = onError;
  });
  const learnLinks = useCallback((lines: readonly Block[]) => {
    for (const b of lines) {
      if (b.link && !linkedText.current.has(b.key)) linkedText.current.set(b.key, b.text);
    }
  }, []);
  useEffect(() => learnLinks(state.blocks), [learnLinks, state]);

  const mounted = useRef(true);
  const syncing = useRef(false);
  const pull = useRef(false);
  /** Saves what changed here, takes in what changed elsewhere; one save at a time. */
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (syncing.current) return;
    syncing.current = true;
    try {
      for (;;) {
        const body = serializeBlocks(blocksRef.current);
        const changed = body !== savedRef.current;
        if (!changed && !pull.current) break;
        pull.current = false;
        const saved = await saveRef.current(changed ? body : baseRef.current, baseRef.current);
        // Nothing saved yet (a template), or gone elsewhere: the page keeps its lines.
        if (!changed && saved.trim() === "") continue;
        baseRef.current = saved;
        const theirs = serializeBlocks(parseBody(saved));
        savedRef.current = theirs;
        // Typing went on while saving: that stays, and is saved next.
        const mine = serializeBlocks(blocksRef.current);
        const merged = mergeLines(body, mine, theirs);
        if (merged === mine) continue;
        const next = adoptBody(merged, blocksRef.current);
        learnLinks(next);
        blocksRef.current = next;
        if (mounted.current) setBlocksState(next);
      }
    } catch (err) {
      // The page still differs from what is saved, so the next edit or closing tries again.
      onErrorRef.current(`Couldn't save the thread: ${message(err)}`);
    } finally {
      syncing.current = false;
    }
  }, [learnLinks]);

  // The thread changed in the database: usually this page's own save coming back.
  const stored = thread?.body;
  useEffect(() => {
    if (stored === undefined || stored === baseRef.current) return;
    pull.current = true;
    void flush();
  }, [stored, flush]);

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
      timer.current = setTimeout(() => void flush(), THREAD_SAVE_MS);
    },
    [flush],
  );

  const linking = useRef(new Set<string>());
  const createRef = useRef(createReminder);
  const rewordRef = useRef(rewordReminder);
  const clock = useRef(now);
  useEffect(() => {
    rewordRef.current = rewordReminder;
    createRef.current = createReminder;
    clock.current = now;
  });

  /**
   * The caret left the checkbox `key`: makes a reminder from it if it names a date,
   * and links it. One already linked passes on its new words.
   */
  const link = useCallback(
    (key: string) => {
      const create = createRef.current;
      const b = blocksRef.current.find((x) => x.key === key);
      const before = linkedText.current.get(key);
      if (b?.link && before !== undefined) {
        const after = b.text;
        if (after === before || after.trim() === "") return;
        linkedText.current.set(key, after);
        rewordRef.current?.(b.link, before, after).catch((err: unknown) => {
          linkedText.current.set(key, before);
          onErrorRef.current(`Couldn't change the reminder: ${message(err)}`);
        });
        return;
      }
      if (!create || !b || linking.current.has(key) || !wantsReminder(b, clock.current(), tz)) {
        return;
      }
      linking.current.add(key);
      create(b.text.trim()).then(
        (id) => {
          linkedText.current.set(key, b.text);
          const next = blocksRef.current.map((x) => (x.key === key ? { ...x, link: id } : x));
          blocksRef.current = next;
          if (mounted.current) setBlocksState(next);
          void flush();
        },
        (err: unknown) => {
          linking.current.delete(key);
          onErrorRef.current(`Couldn't make a reminder: ${message(err)}`);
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
      void flush();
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
