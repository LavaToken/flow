// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { detectOllama, pickOllamaModel } from "./ollama";

describe("detectOllama", () => {
  it("lists model names from /api/tags", async () => {
    const fetchFn = vi.fn(async () =>
      Response.json({ models: [{ name: "llama3.2:latest" }, { name: 3 }, {}] }),
    );
    expect(await detectOllama(fetchFn)).toEqual({ models: ["llama3.2:latest"] });
    expect(fetchFn).toHaveBeenCalledWith("http://localhost:11434/api/tags", expect.anything());
  });

  it("returns null when Ollama is not running or answers badly", async () => {
    expect(await detectOllama(() => Promise.reject(new TypeError("Load failed")))).toBeNull();
    expect(await detectOllama(async () => new Response("nope", { status: 500 }))).toBeNull();
    expect(await detectOllama(async () => new Response("not json"))).toBeNull();
  });
});

describe("pickOllamaModel", () => {
  it("prefers known chat models and skips embedding models", () => {
    expect(pickOllamaModel(["nomic-embed-text:latest", "phi4:latest", "llama3.2:3b"])).toBe(
      "llama3.2:3b",
    );
    expect(pickOllamaModel(["nomic-embed-text:latest", "phi4:latest"])).toBe("phi4:latest");
    expect(pickOllamaModel(["nomic-embed-text:latest"])).toBeNull();
    expect(pickOllamaModel([])).toBeNull();
  });
});
