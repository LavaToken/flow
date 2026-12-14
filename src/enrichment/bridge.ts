import { invoke } from "@tauri-apps/api/core";
import type { LlmEnv } from "./config";

/** FLOW_LLM_* settings from the app's environment and `.env.local` (see llm_env.rs). */
export function loadLlmEnv(): Promise<LlmEnv> {
  return invoke<LlmEnv>("llm_env");
}
