// Bridge to Apple's on-device language model (Foundation Models, macOS 26+).
//
// Built by build.rs into a static library and called from src/apple_llm.rs
// through two C functions. FoundationModels is weakly linked, so the app still
// launches on older macOS and on Macs without Apple Intelligence; every use is
// behind an availability check. Keep this file small: prompts, validation and
// retries live in TypeScript (src/llm/apple.ts).

import Foundation

#if canImport(FoundationModels)
import FoundationModels
#endif

/// Returns "available", or why the model can't be used:
/// "device_not_eligible", "apple_intelligence_not_enabled", "model_not_ready",
/// "unsupported_os" or "unknown". The caller frees the string with
/// `flow_apple_llm_free`.
@_cdecl("flow_apple_llm_availability")
public func flowAppleLlmAvailability() -> UnsafeMutablePointer<CChar>? {
    strdup(availability())
}

/// Frees a string returned by `flow_apple_llm_availability`.
@_cdecl("flow_apple_llm_free")
public func flowAppleLlmFree(_ pointer: UnsafeMutablePointer<CChar>?) {
    free(pointer)
}

/// Callback for `flow_apple_llm_respond`: `ok` is true with the reply's JSON
/// text, false with an error message. The text is only valid during the call.
public typealias FlowAppleLlmCallback = @convention(c) (
    UnsafeMutableRawPointer?, Bool, UnsafePointer<CChar>?
) -> Void

/// Starts a guided generation and returns at once. `requestJSON` is
/// `{"instructions": string, "prompt": string, "schema": <JSON Schema>}`.
/// `callback` is called exactly once, on another thread, with `context`.
@_cdecl("flow_apple_llm_respond")
public func flowAppleLlmRespond(
    _ requestJSON: UnsafePointer<CChar>,
    _ context: UnsafeMutableRawPointer?,
    _ callback: FlowAppleLlmCallback
) {
    let request = String(cString: requestJSON)
    // The context pointer is owned by the Rust side until the callback runs.
    let box = ContextBox(context)
    Task.detached {
        let (ok, text) = await respond(request)
        text.withCString { callback(box.pointer, ok, $0) }
    }
}

private final class ContextBox: @unchecked Sendable {
    let pointer: UnsafeMutableRawPointer?
    init(_ pointer: UnsafeMutableRawPointer?) { self.pointer = pointer }
}

private func availability() -> String {
    #if canImport(FoundationModels)
    guard #available(macOS 26.0, *) else { return "unsupported_os" }
    switch SystemLanguageModel.default.availability {
    case .available:
        return "available"
    case .unavailable(.deviceNotEligible):
        return "device_not_eligible"
    case .unavailable(.appleIntelligenceNotEnabled):
        return "apple_intelligence_not_enabled"
    case .unavailable(.modelNotReady):
        return "model_not_ready"
    case .unavailable:
        return "unknown"
    }
    #else
    return "unsupported_os"
    #endif
}

private func respond(_ requestJSON: String) async -> (Bool, String) {
    #if canImport(FoundationModels)
    guard #available(macOS 26.0, *) else {
        return (false, "Apple's on-device model needs macOS 26 or later")
    }
    let status = availability()
    guard status == "available" else {
        return (false, "Apple's on-device model is unavailable (\(status))")
    }
    do {
        let object = try JSONSerialization.jsonObject(with: Data(requestJSON.utf8))
        guard let request = object as? [String: Any],
            let prompt = request["prompt"] as? String,
            let schemaJSON = request["schema"] as? [String: Any]
        else {
            return (false, "Bad request: expected instructions, prompt and schema")
        }
        let instructions = request["instructions"] as? String
        let schema = try GenerationSchema(
            root: dynamicSchema(schemaJSON, name: "reply"), dependencies: [])
        let session = LanguageModelSession(instructions: instructions)
        let response = try await session.respond(
            to: prompt, schema: schema, includeSchemaInPrompt: true,
            options: GenerationOptions(temperature: 0))
        return (true, response.content.jsonString)
    } catch {
        return (false, describe(error))
    }
    #else
    return (false, "This build has no FoundationModels support")
    #endif
}

#if canImport(FoundationModels)
/// Turns the small JSON Schema subset our prompts use (objects, strings,
/// string enums, numbers, booleans, arrays) into a guided-generation schema.
@available(macOS 26.0, *)
private func dynamicSchema(_ json: [String: Any], name: String) -> DynamicGenerationSchema {
    let description = json["description"] as? String
    if let choices = json["enum"] as? [String] {
        return DynamicGenerationSchema(name: name, description: description, anyOf: choices)
    }
    switch json["type"] as? String {
    case "object":
        let properties = json["properties"] as? [String: Any] ?? [:]
        let required = json["required"] as? [String] ?? []
        // Required fields in the schema's order first, so the model writes
        // them in that order; then any optional ones.
        let order = required + properties.keys.sorted().filter { !required.contains($0) }
        return DynamicGenerationSchema(
            name: name, description: description,
            properties: order.compactMap { key in
                guard let property = properties[key] as? [String: Any] else { return nil }
                return DynamicGenerationSchema.Property(
                    name: key, description: property["description"] as? String,
                    schema: dynamicSchema(property, name: "\(name)_\(key)"),
                    isOptional: !required.contains(key))
            })
    case "array":
        let items = json["items"] as? [String: Any] ?? ["type": "string"]
        return DynamicGenerationSchema(arrayOf: dynamicSchema(items, name: "\(name)_item"))
    case "integer":
        return DynamicGenerationSchema(type: Int.self)
    case "number":
        return DynamicGenerationSchema(type: Double.self)
    case "boolean":
        return DynamicGenerationSchema(type: Bool.self)
    default:
        return DynamicGenerationSchema(type: String.self)
    }
}

@available(macOS 26.0, *)
private func describe(_ error: Error) -> String {
    if let error = error as? LanguageModelSession.GenerationError {
        switch error {
        case .guardrailViolation:
            return "Apple's model declined the note (guardrail)"
        case .exceededContextWindowSize:
            return "The note is too long for Apple's on-device model"
        case .assetsUnavailable:
            return "Apple's on-device model isn't downloaded yet"
        case .rateLimited, .concurrentRequests:
            return "Apple's on-device model is busy, try again"
        case .unsupportedLanguageOrLocale:
            return "Apple's on-device model doesn't support this note's language"
        default:
            break
        }
    }
    return error.localizedDescription
}
#endif
