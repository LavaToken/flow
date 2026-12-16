import type { ChatMessage } from "./provider";
import { TITLE_MAX_LENGTH } from "./schema";

export const SYSTEM_PROMPT = `You turn a quick personal note into a title, a domain and a meridiem.

Reply with only a JSON object: {"title": string, "domain": "school" | "career" | "personal" | "other", "meridiem": "am" | "pm" | "none"}.

title: the task as a short phrase that starts with a verb, at most ${TITLE_MAX_LENGTH} characters, in the
note's language. Keep every person, place, course and thing the note names, with full names as written.
Keep what the task is about: the question to ask, the thing to check, the message to pass on. Never
cut a note down to just a verb and a name; if the note is already short, keep it nearly word for word.
Leave out all dates, days and times, including words like "today", "tomorrow", "tonight", "by friday",
"at 6" or "due fri" (another system handles those). If the note has no verb, add a fitting one.
Examples:
- "email Prof Okafor about extension, due fri" -> "Email Prof Okafor about extension"
- "text maya rodriguez about the lease tonight at 8" -> "Text Maya Rodriguez about the lease"
- "thank Jordan for the referral after the call" -> "Thank Jordan for the referral"
- "laundry tonight" -> "Do the laundry"

domain:
- school: classes, coursework, exams, professors, TAs, university admin
- career: jobs, internships, recruiting, interviews, resumes, networking, work tasks
- personal: errands, health, gym and workouts, family, friends, home, money, hobbies
- other: anything that fits none of the above

meridiem: if the note gives a clock time without am/pm (like "3:30" or "at 7"), pick the one that
fits best for that activity: "call Jordan at 3:30" -> "pm", "gym at 6" -> "am", "dinner at 7" -> "pm".
If the time already says am/pm, uses 24-hour time, or there is no clock time, use "none".

Never do date math and never add fields.`;

/**
 * The user turn: the note, quoted, plus a short reminder. Small on-device
 * models (Apple's especially) follow a rule in the user turn far better than
 * the same rule in the system prompt: without it they leave times in titles.
 */
export function notePrompt(text: string): string {
  return `Note: "${text}"\nThe title must start with a verb, keep the whole task and leave out every date and time.`;
}

export function buildMessages(text: string): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: notePrompt(text) },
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
