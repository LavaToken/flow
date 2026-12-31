import type { NoteDetails, NotesRepository } from "../db/notes";
import type { ThreadsRepository } from "../db/threads";
import { EDITED, type Note, type NoteStatus } from "../domain/note";
import type { When } from "../domain/parser";
import { firstOccurrence, nextOccurrence } from "../domain/recurrence";
import { snoozeUntil, type SnoozeOption } from "../domain/snooze";
import { noteLabel } from "../main-window/groups";
import { hasContent } from "../threads/blocks";
import { appendBullet, matchThreadTarget, parseThreadCapture } from "../threads/capture";
import { templateFor } from "../threads/templates";

/** Reads what a text says about time, and a title for it without the date (src/llm/dates.ts). */
export type ReadText = (text: string, now: Date, tz: string) => When & { title: string };

export interface NotesServiceDeps {
  notes: NotesRepository;
  threads: ThreadsRepository;
  /** Loaded lazily: the date code shouldn't slow a window down. */
  loadReader: () => Promise<ReadText>;
  /** Queues a saved note for the model. */
  enqueue: (id: string) => void;
  /** Tells every window that notes changed, and brings the reminders up to date. */
  changed: () => void;
  now?: () => Date;
  timeZone?: () => string;
}

export type NotesService = ReturnType<typeof createNotesService>;

/** Reopening a repeating note this soon after its tick takes the tick back (ms). */
export const UNTICK_MS = 60 * 60 * 1000;

/**
 * What the windows do with notes, apart from drawing them: save, tick, repeat,
 * snooze, and keep threads and their reminders in step. All three windows use it.
 */
export function createNotesService(deps: NotesServiceDeps) {
  const { notes, threads, changed } = deps;
  const now = deps.now ?? (() => new Date());
  const tz = deps.timeZone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const warn = (what: string, err: unknown) => console.warn(`flow: ${what}`, err);
  /** Notes whose text is being read for dates right now. */
  const reading = new Map<string, Promise<void>>();

  const savingThread = new Map<string, Promise<unknown>>();

  /** Writes the dates in the note's own words, relative to when it was typed. Never throws. */
  async function readDates(note: Note): Promise<void> {
    try {
      const read = await deps.loadReader();
      const when = read(note.raw_text, new Date(note.created_at), tz());
      if (when.due === null && when.recurrence === null) return;
      await notes.setWhen(note.id, when);
      changed();
    } catch (err) {
      warn(`could not read the dates in ${note.id}`, err);
    }
  }

  /**
   * Saves a note: the raw text first, then its dates (so it reminds even without a
   * model), then the model's queue. Resolves as soon as the text is safe.
   */
  async function createNote(text: string): Promise<Note> {
    const note = await notes.create(text, { now: now() });
    changed();
    const done = readDates(note).finally(() => {
      reading.delete(note.id);
      deps.enqueue(note.id);
    });
    reading.set(note.id, done);
    return note;
  }

  /** The open reminder "for Sam meeting: …" points at, or null (see threads/capture.ts). */
  async function threadTargetOf(text: string) {
    const capture = parseThreadCapture(text);
    if (!capture) return null;
    const target = matchThreadTarget(await notes.list(), capture.target);
    return target ? { note: target, line: capture.text } : null;
  }

  /**
   * Reopens a note. Un-ticking one that repeats takes back the copy its tick made.
   * Restored from the Archive later it comes back as a one-off: the copy carries the
   * series (and its reminders) on.
   */
  async function reopen(id: string): Promise<void> {
    const copy = await notes.openCopyOf(id);
    if (copy) {
      const [original, thread] = await Promise.all([notes.get(id), threads.get(copy.id)]);
      const ticked = Date.parse(original?.done_at ?? "");
      const recent = now().getTime() - ticked < UNTICK_MS && copy.reminded_at === null;
      const edited =
        copy.armed_at !== null || (original?.title != null && copy.title !== original.title);
      if (recent && !edited && !hasContent(thread?.body)) {
        await notes.undoRecurring(id, copy.id, now());
        return;
      }
      // The copy has something of its own: it carries the series on, this one is a one-off.
    }
    await notes.setStatus(id, "open", now());
  }

  /**
   * Ticks or reopens a note. Ticking a repeating note archives it and adds the
   * next one: resolves to that note's id (for undo). `doneAt` keeps an earlier
   * archive time.
   */
  async function setStatus(
    id: string,
    status: NoteStatus,
    doneAt?: string,
  ): Promise<string | null> {
    // "Water plants every day" ticked the moment it was typed still repeats.
    await reading.get(id);
    let nextId: string | null = null;
    if (status === "open") {
      await reopen(id);
    } else {
      const note = await notes.get(id);
      const at = now();
      const next = note?.status === "open" ? nextOccurrence(note, at, tz()) : null;
      if (next) {
        const copy = await notes.completeRecurring(id, next, at);
        nextId = copy?.id ?? null;
        if (copy && copy.enrichment_status !== "done") deps.enqueue(copy.id);
      } else {
        await notes.setStatus(id, "done", doneAt === undefined ? at : new Date(doneAt));
      }
    }
    changed();
    return nextId;
  }

  return {
    createNote,

    /** The label of the reminder whose thread `text` would go to, for the capture bar. */
    threadLabel: async (text: string): Promise<string | null> => {
      const target = await threadTargetOf(text);
      return target ? noteLabel(target.note) : null;
    },

    /**
     * Saves what was typed in the capture bar or the main window's field. "for Sam
     * meeting: ask about budget" adds a line to that reminder's thread when exactly
     * one open reminder matches; anything else becomes a note.
     */
    saveNote: async (text: string): Promise<Note> => {
      const target = await threadTargetOf(text);
      if (!target) return createNote(text);
      const thread = await threads.get(target.note.id);
      const base = thread && thread.body.trim() !== "" ? thread.body : templateFor(target.note);
      await threads.save(target.note.id, appendBullet(base, target.line), { base, now: now() });
      changed();
      return target.note;
    },

    setStatus,

    /** The Done button on a banner: ticks the note if it is still open. */
    finish: async (id: string): Promise<void> => {
      if ((await notes.get(id))?.status === "open") await setStatus(id, "done");
    },

    /**
     * Saves a thread, merged with lines added since `base` (see ThreadsRepository).
     * One save per thread at a time: a second tick builds on the first.
     */
    saveThread: (noteId: string, body: string, base: string): Promise<string> => {
      const before = savingThread.get(noteId) ?? Promise.resolve();
      const save = before.then(() => threads.save(noteId, body, { base, now: now() }));
      const settled = save.catch(() => {});
      savingThread.set(noteId, settled);
      void settled.then(() => {
        if (savingThread.get(noteId) === settled) savingThread.delete(noteId);
      });
      return save;
    },

    setDetails: async (id: string, details: NoteDetails): Promise<void> => {
      await notes.setDetails(id, details, now());
      changed();
    },

    /** A snooze button on a banner. */
    snooze: async (id: string, option: SnoozeOption): Promise<void> => {
      const until = snoozeUntil(option, now(), tz()).toISOString();
      await notes.setDetails(id, { snoozed_until: until }, now());
      changed();
    },

    /** Deletes a note for good; an open one also leaves the crop-out window and the reminders. */
    deleteNote: async (id: string): Promise<void> => {
      await notes.deleteNote(id);
      changed();
    },

    /**
     * A thread checkbox that is also a reminder was reworded from `before` to
     * `after`: a new date moves the reminder, new words retitle it.
     */
    rewordLinked: async (id: string, before: string, after: string): Promise<void> => {
      const note = await notes.get(id);
      if (!note || after.trim() === "") return;
      const read = await deps.loadReader();
      const at = now();
      const [was, is] = [read(before, at, tz()), read(after, at, tz())];
      const details: NoteDetails = {};
      const moved =
        was.due !== is.due ||
        was.due_confidence !== is.due_confidence ||
        was.remind_before !== is.remind_before;
      if (moved && is.due !== null && is.due_confidence !== "none") {
        details.due = { due: is.due, due_confidence: is.due_confidence };
        details.remind_before = is.remind_before;
      }
      if (was.recurrence !== is.recurrence && is.recurrence !== null) {
        details.recurrence = is.recurrence;
      }
      if (was.title !== is.title) details.title = is.title;
      if (Object.keys(details).length === 0) return;
      await notes.setDetails(id, details, at);
      changed();
    },

    /**
     * At launch: reads the dates of notes no model has sorted yet, and gives open
     * repeating notes without a date their first one. Ones already over don't go off.
     */
    catchUp: async (): Promise<void> => {
      const at = now();
      for (const note of await notes.list()) {
        if (note.status !== "open" || note.due !== null || note.edited & EDITED.due) continue;
        if (note.enrichment_status !== "done") {
          await readDates(note);
          const due = (await notes.get(note.id))?.due;
          if (due && Date.parse(due) <= at.getTime()) await notes.markReminded(note.id, at);
        } else if (note.recurrence !== null) {
          const { due, due_confidence } = firstOccurrence(note.recurrence, at, tz());
          await notes.setDetails(note.id, { due: { due, due_confidence } }, at);
        }
      }
    },
  };
}
