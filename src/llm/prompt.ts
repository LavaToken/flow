import type { ChatMessage } from "./provider";
import { TITLE_MAX_LENGTH } from "./schema";

export const SYSTEM_PROMPT = `You turn a quick personal note into a title, a domain and a meridiem.

Reply with only a JSON object: {"title": string, "domain": "school" | "career" | "personal" | "other", "meridiem": "am" | "pm" | "none"}.

title: a short action-oriented summary, at most ${TITLE_MAX_LENGTH} characters, in the note's language.
Do not include dates, days, or times in the title (another system handles those).
Example: "email Prof Lee about extension, due fri" -> "Email Prof Lee about extension".

domain:
- school: classes, coursework, exams, professors, TAs, university admin
- career: jobs, internships, recruiting, interviews, resumes, networking, work tasks
- personal: errands, health, family, friends, home, money, hobbies
- other: anything that fits none of the above

meridiem: if the note gives a clock time without am/pm (like "3:30" or "at 7"), pick the one that
fits best for that activity: "call Scott at 3:30" -> "pm", "gym at 6" -> "am", "dinner at 7" -> "pm".
If the time already says am/pm, uses 24-hour time, or there is no clock time, use "none".

Never do date math and never add fields.`;

export function buildMessages(text: string): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: text },
  ];
}

/** Appended after an invalid reply so the retry can correct itself. */
export function buildRetryMessages(
  previous: ChatMessage[],
  badReply: string,
  problem: string,
): ChatMessage[] {
  return [
    ...previous,
    { role: "assistant", content: badReply },
    {
      role: "user",
      content: `That reply was invalid (${problem}). Reply again with only the JSON object.`,
    },
  ];
}
