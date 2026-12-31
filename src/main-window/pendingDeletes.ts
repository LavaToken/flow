/**
 * Notes deleted moments ago, whose undo window is still open. Kept outside the
 * window so that quitting flow within those seconds doesn't bring them back.
 */
const KEY = "flow.pendingDeletes";

export interface PendingDeletes {
  add(id: string): void;
  remove(id: string): void;
  list(): string[];
}

export function createPendingDeletes(
  storage: Pick<Storage, "getItem" | "setItem">,
): PendingDeletes {
  const list = (): string[] => {
    try {
      const ids: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
      return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
    } catch {
      return [];
    }
  };
  const write = (ids: string[]) => {
    try {
      storage.setItem(KEY, JSON.stringify(ids));
    } catch (err) {
      // Then a quit within the undo window keeps the note: the safe side.
      console.warn("flow: could not remember a delete", err);
    }
  };
  return {
    list,
    add: (id) => write([...list().filter((x) => x !== id), id]),
    remove: (id) => write(list().filter((x) => x !== id)),
  };
}
