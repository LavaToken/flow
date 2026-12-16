//! Apple's on-device language model (Foundation Models, macOS 26 with Apple
//! Intelligence), through the Swift bridge in swift/AppleLLM.swift that
//! build.rs compiles and links. The webview builds prompts and validates
//! replies (src/llm/apple.ts); this module only passes them through.
//! Elsewhere every command reports "unsupported_platform".

/// Why the model can't be used, or "available". One of: available,
/// device_not_eligible, apple_intelligence_not_enabled, model_not_ready,
/// unsupported_os, unsupported_platform, unknown.
#[tauri::command]
pub fn apple_llm_availability() -> String {
    imp::availability()
}

/// Runs one guided generation and returns the reply's JSON text.
#[tauri::command]
pub async fn apple_llm_respond(
    instructions: String,
    prompt: String,
    schema: serde_json::Value,
) -> Result<String, String> {
    let request = serde_json::json!({
        "instructions": instructions,
        "prompt": prompt,
        "schema": schema,
    })
    .to_string();
    imp::respond(request).await
}

/// Opens System Settings at Apple Intelligence & Siri, where the user turns
/// the model on.
#[tauri::command]
pub fn open_apple_intelligence_settings() -> Result<(), String> {
    imp::open_settings()
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::{CStr, CString, c_char, c_void};
    use std::sync::mpsc::{SyncSender, sync_channel};

    type Callback = extern "C" fn(*mut c_void, bool, *const c_char);

    unsafe extern "C" {
        fn flow_apple_llm_availability() -> *mut c_char;
        fn flow_apple_llm_free(pointer: *mut c_char);
        fn flow_apple_llm_respond(request: *const c_char, context: *mut c_void, callback: Callback);
    }

    const SETTINGS_URL: &str = "x-apple.systempreferences:com.apple.Siri-Settings.extension";

    pub fn availability() -> String {
        // SAFETY: the Swift side returns a strdup'd C string (or null), freed below.
        unsafe {
            let pointer = flow_apple_llm_availability();
            if pointer.is_null() {
                return "unknown".into();
            }
            let status = CStr::from_ptr(pointer).to_string_lossy().into_owned();
            flow_apple_llm_free(pointer);
            status
        }
    }

    type Reply = Result<String, String>;

    extern "C" fn on_reply(context: *mut c_void, ok: bool, text: *const c_char) {
        // SAFETY: `context` is the Box made in `respond`; Swift calls this exactly once.
        let sender = unsafe { Box::from_raw(context.cast::<SyncSender<Reply>>()) };
        let text = if text.is_null() {
            String::new()
        } else {
            // SAFETY: Swift passes a NUL-terminated string valid for this call.
            unsafe { CStr::from_ptr(text) }
                .to_string_lossy()
                .into_owned()
        };
        // The receiver may be gone if the command was dropped; nothing to do then.
        let _ = sender.send(if ok { Ok(text) } else { Err(text) });
    }

    pub async fn respond(request: String) -> Reply {
        let request = CString::new(request).map_err(|err| err.to_string())?;
        let (sender, receiver) = sync_channel::<Reply>(1);
        let context = Box::into_raw(Box::new(sender)).cast::<c_void>();
        // SAFETY: the Swift side copies `request` before returning and hands
        // `context` back to `on_reply` exactly once.
        unsafe { flow_apple_llm_respond(request.as_ptr(), context, on_reply) };
        tauri::async_runtime::spawn_blocking(move || receiver.recv())
            .await
            .map_err(|err| err.to_string())?
            .map_err(|_| "Apple's on-device model gave no reply".to_string())?
    }

    pub fn open_settings() -> Result<(), String> {
        std::process::Command::new("open")
            .arg(SETTINGS_URL)
            .status()
            .map_err(|err| err.to_string())
            .and_then(|status| {
                if status.success() {
                    Ok(())
                } else {
                    Err(format!("open {SETTINGS_URL} failed: {status}"))
                }
            })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn reports_a_known_status() {
            let known = [
                "available",
                "device_not_eligible",
                "apple_intelligence_not_enabled",
                "model_not_ready",
                "unsupported_os",
                "unknown",
            ];
            let status = availability();
            assert!(known.contains(&status.as_str()), "{status}");
        }

        /// Runs the real model; only meaningful where it is available.
        /// `cargo test -- --ignored apple_llm` to try it.
        #[test]
        #[ignore]
        fn answers_with_schema_json() {
            if availability() != "available" {
                return;
            }
            let request = serde_json::json!({
                "instructions": "Give the note a short title.",
                "prompt": "buy milk and eggs tomorrow",
                "schema": {
                    "type": "object",
                    "properties": { "title": { "type": "string" } },
                    "required": ["title"],
                },
            })
            .to_string();
            let reply = tauri::async_runtime::block_on(respond(request)).unwrap();
            let json: serde_json::Value = serde_json::from_str(&reply).unwrap();
            assert!(json["title"].is_string(), "{reply}");
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub fn availability() -> String {
        "unsupported_platform".into()
    }

    pub async fn respond(_request: String) -> Result<String, String> {
        Err("Apple's on-device model is only available on macOS".into())
    }

    pub fn open_settings() -> Result<(), String> {
        Err("Apple Intelligence settings are only available on macOS".into())
    }
}
