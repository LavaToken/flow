// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createNotesRepository } from "../db/notes";
import { createTestDriver } from "../test/sqliteDriver";
import { startEnrichment } from "./start";

describe("startEnrichment", () => {
  it("returns null and leaves notes pending when no provider is configured", async () => {
    const notes = createNotesRepository(createTestDriver().driver);
    await notes.create("call mom", { id: "n1" });
    const log = vi.fn();

    const queue = await startEnrichment({
      notes,
      loadLlmEnv: async () => ({ env: {}, dotenv: null }),
      log,
    });

    expect(queue).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^disabled: .*FLOW_LLM_MODEL/));
    expect((await notes.get("n1"))?.enrichment_status).toBe("pending");
  });

  it("returns null when the settings can't be loaded", async () => {
    const notes = createNotesRepository(createTestDriver().driver);
    const queue = await startEnrichment({
      notes,
      loadLlmEnv: () => Promise.reject(new Error("no ipc")),
      log: () => {},
    });
    expect(queue).toBeNull();
  });
});
