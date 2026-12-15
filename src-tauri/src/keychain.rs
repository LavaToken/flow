//! LLM API keys in the OS credential store (macOS Keychain, Windows Credential
//! Manager, Secret Service on Linux). Keys never go in settings.json.
//!
//! One entry per provider, so switching providers keeps both keys.

use std::collections::HashMap;

/// Keychain service name: the app's bundle identifier.
const SERVICE: &str = "com.lavatoken.flow";

/// Providers that can hold a key. Matches `LlmProviderName` in the frontend.
pub const PROVIDERS: &[&str] = &["openai-compatible", "anthropic"];

fn account(provider: &str) -> Result<String, String> {
    if PROVIDERS.contains(&provider) {
        Ok(format!("llm-api-key:{provider}"))
    } else {
        Err(format!("unknown provider {provider}"))
    }
}

fn entry(provider: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, &account(provider)?).map_err(|err| err.to_string())
}

/// The stored key, or None when there is none (or the keychain can't be read).
pub fn get(provider: &str) -> Option<String> {
    let entry = match entry(provider) {
        Ok(entry) => entry,
        Err(err) => {
            eprintln!("flow: keychain unavailable: {err}");
            return None;
        }
    };
    match entry.get_password() {
        Ok(key) => Some(key),
        Err(keyring::Error::NoEntry) => None,
        Err(err) => {
            eprintln!("flow: could not read {provider} API key from keychain: {err}");
            None
        }
    }
}

/// Every stored key, by provider.
pub fn all() -> HashMap<String, String> {
    PROVIDERS
        .iter()
        .filter_map(|p| get(p).map(|key| (p.to_string(), key)))
        .collect()
}

#[tauri::command]
pub fn set_api_key(provider: String, key: String) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("API key is empty".into());
    }
    entry(&provider)?
        .set_password(key)
        .map_err(|err| format!("could not save API key: {err}"))
}

#[tauri::command]
pub fn delete_api_key(provider: String) -> Result<(), String> {
    match entry(&provider)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(format!("could not remove API key: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_are_per_known_provider() {
        assert_eq!(account("anthropic").as_deref(), Ok("llm-api-key:anthropic"));
        assert!(account("../etc").is_err());
    }
}
