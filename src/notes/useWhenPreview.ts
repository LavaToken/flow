import { useEffect, useState } from "react";
import { describeWhen } from "../domain/describeWhen";
import type { When } from "../domain/parser";

/** How long after a keystroke the text is read (ms). */
export const PREVIEW_MS = 120;

/**
 * The date flow understands in `text`, in words, shown while it is being typed.
 * Null while there is none (or for text that changed since). Never throws: the
 * preview is a hint, saving doesn't depend on it.
 */
export function useWhenPreview(
  text: string,
  readWhen: ((text: string) => Promise<When>) | undefined,
): string | null {
  const [preview, setPreview] = useState<string | null>(null);
  const blank = text.trim() === "";
  useEffect(() => {
    if (!readWhen || blank) return;
    let current = true;
    const timer = setTimeout(() => {
      readWhen(text).then(
        (when) => {
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (current) setPreview(describeWhen(when, new Date(), tz));
        },
        () => {
          if (current) setPreview(null);
        },
      );
    }, PREVIEW_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text, blank, readWhen]);
  return blank ? null : preview;
}
