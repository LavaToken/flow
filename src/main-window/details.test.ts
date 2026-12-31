// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Note } from "../domain/note";
import {
  applyDetails,
  describeDetails,
  detailsToSave,
  draftFromNote,
  dueFromDraft,
  inverseDetails,
  isDirty,
  withDayForTime,
} from "./details";

const LA = "America/Los_Angeles";
const NOW = new Date("2026-12-10T18:00:00.000Z"); // Thu, 10:00

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    raw_text: "call jordan fri 3:30",
    title: "Call Jordan",
    domain: "career",
    due: null,
    due_confidence: "none",
    status: "open",
    enrichment_status: "done",
    created_at: "2026-12-10T00:00:00.000Z",
    done_at: null,
    urgency: null,
    recurrence: null,
    snoozed_until: null,
    remind_before: null,
    armed_at: null,
    reminded_at: null,
    recurrence_day: null,
    repeat_of: null,
    edited: 0,
    ...overrides,
  };
}

describe("draftFromNote", () => {
  it("shows an exact due as date and time in the user's zone", () => {
    const n = note({ due: "2026-12-18T23:30:00.000Z", due_confidence: "exact" });
    expect(draftFromNote(n, LA)).toEqual({
      title: "Call Jordan",
      date: "2026-12-18",
      time: "15:30",
      domain: "career",
      urgency: null,
      recurrence: "",
      remind_before: null,
    });
    expect(draftFromNote(n, "Asia/Tokyo")).toMatchObject({ date: "2026-12-19", time: "08:30" });
  });

  it("shows a fuzzy due as a date without a time, and raw text for an untitled note", () => {
    const n = note({
      title: null,
      domain: null,
      due: "2026-12-18T17:00:00.000Z",
      due_confidence: "fuzzy",
    });
    expect(draftFromNote(n, LA)).toEqual({
      title: "call jordan fri 3:30",
      date: "2026-12-18",
      time: "",
      domain: "",
      urgency: null,
      recurrence: "",
      remind_before: null,
    });
  });
});

describe("dueFromDraft", () => {
  it("makes a date and time an exact instant in the zone, across DST", () => {
    expect(dueFromDraft("2026-12-18", "15:30", LA)).toEqual({
      due: "2026-12-18T23:30:00.000Z",
      due_confidence: "exact",
    });
    expect(dueFromDraft("2026-07-04", "09:05", LA)).toEqual({
      due: "2026-07-04T16:05:00.000Z",
      due_confidence: "exact",
    });
  });

  it("makes a date alone fuzzy at 09:00, and no date null", () => {
    expect(dueFromDraft("2026-12-18", "", LA)).toEqual({
      due: "2026-12-18T17:00:00.000Z",
      due_confidence: "fuzzy",
    });
    expect(dueFromDraft("", "15:30", LA)).toBeNull();
  });

  it("returns undefined for unreadable input", () => {
    expect(dueFromDraft("12/18/2026", "", LA)).toBeUndefined();
    expect(dueFromDraft("2026-12-18", "3pm", LA)).toBeUndefined();
    expect(dueFromDraft("2026-13-01", "", LA)).toBeUndefined();
  });
});

describe("withDayForTime", () => {
  // Thu, Dec 31, 2:00 PM in Los Angeles (already Jan 1 in Tokyo).
  const now = new Date("2026-12-31T22:00:00.000Z");
  const draft = draftFromNote(note(), LA);

  it("picks today while the time is ahead, else tomorrow, in the user's zone", () => {
    expect(withDayForTime({ ...draft, time: "15:30" }, now, LA).date).toBe("2026-12-31");
    expect(withDayForTime({ ...draft, time: "14:00" }, now, LA).date).toBe("2027-01-01");
    expect(withDayForTime({ ...draft, time: "09:00" }, now, LA).date).toBe("2027-01-01");
    expect(withDayForTime({ ...draft, time: "15:30" }, now, "Asia/Tokyo").date).toBe("2027-01-01");
  });

  it("leaves a draft with a date, or without a time, alone", () => {
    const dated = { ...draft, date: "2027-02-01", time: "09:00" };
    expect(withDayForTime(dated, now, LA)).toBe(dated);
    expect(withDayForTime(draft, now, LA)).toBe(draft);
  });
});

describe("detailsToSave", () => {
  it("returns only the changed fields", () => {
    const n = note({ due: "2026-12-18T17:00:00.000Z", due_confidence: "fuzzy" });
    const draft = draftFromNote(n, LA);
    expect(detailsToSave(n, draft, LA, NOW)).toEqual({});
    expect(isDirty(n, draft, LA)).toBe(false);
    expect(
      detailsToSave(n, { ...draft, title: " Call Jordan back ", domain: "" }, LA, NOW),
    ).toEqual({
      title: "Call Jordan back",
      domain: null,
    });
    expect(detailsToSave(n, { ...draft, time: "08:00" }, LA, NOW)).toEqual({
      due: { due: "2026-12-18T16:00:00.000Z", due_confidence: "exact" },
    });
    expect(detailsToSave(n, { ...draft, date: "", time: "" }, LA, NOW)).toEqual({ due: null });
  });

  it("saves, clears and applies urgency", () => {
    const n = note();
    const draft = { ...draftFromNote(n, LA), urgency: 2 as const };
    expect(isDirty(n, draft, LA)).toBe(true);
    expect(detailsToSave(n, draft, LA, NOW)).toEqual({ urgency: 2 });
    expect(applyDetails(n, { urgency: 2 }).urgency).toBe(2);
    const urgent = note({ urgency: 3 });
    expect(detailsToSave(urgent, { ...draftFromNote(urgent, LA), urgency: null }, LA, NOW)).toEqual(
      {
        urgency: null,
      },
    );
  });

  it("rejects a blank title", () => {
    const n = note();
    expect(() => detailsToSave(n, { ...draftFromNote(n, LA), title: "  " }, LA, NOW)).toThrow(
      RangeError,
    );
  });
});

describe("reminders and repeats set by hand", () => {
  it("gives a repeat without a date its first one, and undoes both", () => {
    const n = note({ due: null, due_confidence: "none" });
    const details = detailsToSave(n, { ...draftFromNote(n, LA), recurrence: "daily" }, LA, NOW);
    expect(details).toEqual({
      recurrence: "daily",
      due: { due: "2026-12-11T17:00:00.000Z", due_confidence: "fuzzy" },
    });
    expect(describeDetails(details)).toBe("Changed repeat of");
    const saved = applyDetails(n, details);
    expect(applyDetails(saved, inverseDetails(n, details))).toEqual(n);
  });

  it("sets an early reminder, keeping the due time, and drops it with the date", () => {
    const n = note({ due: "2026-12-18T23:30:00.000Z", due_confidence: "exact" });
    const details = detailsToSave(n, { ...draftFromNote(n, LA), remind_before: 30 }, LA, NOW);
    expect(details).toEqual({ remind_before: 30 });
    const saved = applyDetails(n, details);
    expect(saved).toMatchObject({ due: n.due, remind_before: 30 });
    const cleared = { ...draftFromNote(saved, LA), date: "", time: "", remind_before: null };
    const clear = detailsToSave(saved, cleared, LA, NOW);
    expect(clear).toEqual({ due: null });
    expect(applyDetails(saved, clear).remind_before).toBeNull();
    expect(applyDetails(applyDetails(saved, clear), inverseDetails(saved, clear))).toEqual(saved);
  });
});
