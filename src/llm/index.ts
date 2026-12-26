export type { ParseNote, ParseResult, ParsedNote, ParseFailureReason } from "../domain/parser";
// createAnthropicProvider is left out on purpose: importing it here would load the
// Anthropic SDK for everyone. createProvider loads it when Claude is the provider.
export type { AnthropicConfig } from "./anthropic";
export { DEFAULT_ANTHROPIC_MODEL } from "./anthropicModel";
export {
  APPLE_AVAILABILITY,
  createAppleProvider,
  describeAppleAvailability,
  toAppleAvailability,
  type AppleAvailability,
  type AppleConfig,
  type AppleRequest,
  type AppleRespond,
} from "./apple";
export {
  configFromEnv,
  createProvider,
  describeProvider,
  PROVIDER_NAMES,
  type ProviderConfig,
  type ProviderDeps,
} from "./config";
export { DEFAULT_DUE_HOUR, extractDue, type ExtractedDue } from "./dates";
export {
  formatReport,
  parseEvalCases,
  runEval,
  summarize,
  TITLE_PASS_F1,
  type CaseScore,
  type EvalCase,
  type EvalSummary,
} from "./eval";
export {
  createOpenAICompatibleProvider,
  type FetchLike,
  type OpenAICompatibleConfig,
} from "./openaiCompatible";
export { createParseNote, MAX_ATTEMPTS } from "./parseNote";
export {
  ProviderError,
  type ChatMessage,
  type CompletionRequest,
  type LlmProvider,
} from "./provider";
