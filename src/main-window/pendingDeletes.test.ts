import { expect, it } from "vitest";
import { createPendingDeletes } from "./pendingDeletes";

it("remembers deletes until they are done or undone, and survives bad data", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  const pending = createPendingDeletes(storage);
  pending.add("a");
  pending.add("b");
  pending.add("a");
  pending.remove("b");
  expect(createPendingDeletes(storage).list()).toEqual(["a"]);
  for (const key of data.keys()) data.set(key, "{not json");
  expect(pending.list()).toEqual([]);
});
