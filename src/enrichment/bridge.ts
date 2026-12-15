import { invoke } from "@tauri-apps/api/core";
import type { LlmEnv } from "./config";

/** FLOW_LLM_* env vars, `.env.local` and settings.json (see llm_env.rs). */
export function loadLlmEnv(): Promise<LlmEnv> {
  return invoke<LlmEnv>("llm_env");
}

/** Creates settings.json; rejects if it already exists (see settings.rs). */
export function createSettings(contents: string): Promise<void> {
  return invoke("create_settings", { contents });
}
