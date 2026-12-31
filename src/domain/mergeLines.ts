/**
 * Three-way merge of a text, line by line: `mine` and `theirs` both started from
 * `base`. A line one side added, changed or removed is added, changed or removed;
 * when both changed the same line, both versions are kept, unless it is a checkbox
 * one side ticked and the other reworded: that is one line with both changes.
 * Nothing either side typed is dropped. Pure.
 */
export function mergeLines(base: string, mine: string, theirs: string): string {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const lines = split(base);
  const a = diff(lines, split(mine));
  const b = diff(lines, split(theirs));
  const out: string[] = [];
  for (let i = 0; i <= lines.length; i++) {
    const ours = a.added[i] ?? [];
    out.push(...ours, ...without(b.added[i] ?? [], ours));
    const line = lines[i];
    if (line === undefined) continue;
    const [x, y] = [a.lines[i] ?? null, b.lines[i] ?? null];
    if (x === y || y === line) {
      if (x !== null) out.push(x);
    } else if (x === line) {
      if (y !== null) out.push(y);
    } else {
      // Both changed it. An edit wins over a delete.
      out.push(...(x !== null && y !== null ? mergeChecks(line, x, y) : [x ?? y ?? line]));
    }
  }
  return out.join("\n");
}

/** A line both sides changed: one checkbox if one ticked it and the other reworded it, else both. */
function mergeChecks(base: string, mine: string, theirs: string): string[] {
  const read = (line: string) => /^(\s*- \[)([ xX])(\] .*)$/.exec(line);
  const [was, x, y] = [read(base), read(mine), read(theirs)];
  if (!was || !x || !y) return [mine, theirs];
  const pick = (k: 1 | 2 | 3) => (x[k] === was[k] ? y[k] : y[k] === was[k] ? x[k] : null);
  const parts = ([1, 2, 3] as const).map((k) => (x[k] === y[k] ? x[k] : pick(k)));
  return parts.some((p) => p === null) ? [mine, theirs] : [parts.join("")];
}

const split = (text: string) => (text === "" ? [] : text.split("\n"));

/** `lines` without the ones already in `present`, counting repeats. */
function without(lines: readonly string[], present: readonly string[]): string[] {
  const left = [...present];
  return lines.filter((line) => {
    const at = left.indexOf(line);
    if (at === -1) return true;
    left.splice(at, 1);
    return false;
  });
}

interface Diff {
  /** Per base line: what it is now, itself when unchanged; null once removed. */
  lines: (string | null)[];
  /** Per base line (and one past the end): lines added just before it. */
  added: string[][];
}

/** Longest-common-subsequence diff; as many new lines as old ones in one place are changes, line by line. */
function diff(base: readonly string[], next: readonly string[]): Diff {
  const n = base.length;
  const m = next.length;
  // length[i][j]: common lines in base[i..] and next[j..].
  const length = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const row = length[i];
      const below = length[i + 1];
      if (!row || !below) continue;
      row[j] =
        base[i] === next[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const lines: (string | null)[] = base.map(() => null);
  const added: string[][] = Array.from({ length: n + 1 }, () => []);
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && base[i] === next[j]) {
      lines[i] = base[i] ?? null;
      i++;
      j++;
      continue;
    }
    // One run of changes: base lines from `spot` to i went, `fresh` came in their place.
    const spot = i;
    const fresh: string[] = [];
    while ((i < n || j < m) && !(i < n && j < m && base[i] === next[j])) {
      if (j < m && (i === n || (length[i]?.[j + 1] ?? 0) >= (length[i + 1]?.[j] ?? 0))) {
        fresh.push(next[j] ?? "");
        j++;
      } else {
        i++;
      }
    }
    if (fresh.length === i - spot) fresh.forEach((line, k) => (lines[spot + k] = line));
    else added[spot] = fresh;
  }
  return { lines, added };
}
