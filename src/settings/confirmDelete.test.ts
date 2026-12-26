// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseSettings, serializeSettings } from "../enrichment/settings";
import { confirmDeleteSetting, withConfirmDelete } from "./confirmDelete";

describe("confirm before deleting", () => {
  it("asks unless it was turned off", () => {
    expect(confirmDeleteSetting({})).toBe(true);
    expect(confirmDeleteSetting({ notes: { confirm_delete: false } })).toBe(false);
  });

  it("survives a round trip through settings.json, keeping everything else", () => {
    const before = { digest: { enabled: false } };
    const off = parseSettings(serializeSettings(withConfirmDelete(before, false)));
    expect(off).toEqual({ digest: { enabled: false }, notes: { confirm_delete: false } });
    expect(withConfirmDelete(off, true)).toEqual(before);
  });
});
