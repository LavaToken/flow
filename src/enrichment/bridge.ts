import { invoke } from "@tauri-apps/api/core";
import { toAppleAvailability, type AppleAvailability, type AppleRequest } from "../llm/apple";
import type { LlmEnv } from "./config";

/** FLOW_LLM_* env vars, `.env.local`, settings.json and keychain keys (see llm_env.rs). */
export function loadLlmEnv(): Promise<LlmEnv> {
  return invoke<LlmEnv>("llm_env");
}

/** Creates settings.json; rejects if it already exists (see settings.rs). */
export function createSettings(contents: string): Promise<void> {
  return invoke("create_settings", { contents });
}

/** Whether Apple's on-device model can run here, or why not (see apple_llm.rs). */
export async function appleAvailability(): Promise<AppleAvailability> {
  return toAppleAvailability(await invoke<string>("apple_llm_availability"));
}

/** One guided generation on Apple's on-device model. Rejects with the reason. */
export function appleRespond(request: AppleRequest): Promise<string> {
  return invoke<string>("apple_llm_respond", { ...request });
}

/** Opens System Settings at Apple Intelligence & Siri. */
export function openAppleIntelligenceSettings(): Promise<void> {
  return invoke("open_apple_intelligence_settings");
}
