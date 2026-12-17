//! Hands the LLM provider settings to the webview, which cannot read the
//! process environment or files: `FLOW_LLM_*` environment variables and a
//! `.env.local` file (debug builds only; the same sources as `npm run parse`), plus the app's
//! `settings.json` and the API keys saved in the OS keychain.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

use crate::{keychain, settings};

/// Environment variables passed through. `ANTHROPIC_API_KEY` is the Anthropic
/// SDK's usual key, which the SDK cannot read itself inside a webview.
const PREFIX: &str = "FLOW_LLM_";
const EXTRA_KEYS: &[&str] = &["ANTHROPIC_API_KEY"];

#[derive(serde::Serialize)]
pub struct LlmEnv {
    /// Matching process environment variables.
    env: HashMap<String, String>,
    /// Raw contents of the first `.env.local` found, parsed by the frontend.
    dotenv: Option<String>,
    /// Raw contents of settings.json, or None if it doesn't exist yet.
    settings: Option<String>,
    /// API keys from the OS keychain, by provider. Lowest precedence.
    api_keys: HashMap<String, String>,
}

#[tauri::command]
pub fn llm_env<R: Runtime>(app: AppHandle<R>) -> LlmEnv {
    LlmEnv {
        env: filter_env(std::env::vars()),
        // `.env.local` is a developer convenience: a release build ignores it, so a
        // stray file in whatever folder the app was started from can't redirect it.
        dotenv: std::env::current_dir()
            .ok()
            .filter(|_| cfg!(debug_assertions))
            .and_then(|dir| find_dotenv(&dir))
            .and_then(|path| match std::fs::read_to_string(&path) {
                Ok(text) => Some(text),
                Err(err) => {
                    eprintln!("flow: could not read {}: {err}", path.display());
                    None
                }
            }),
        settings: settings::path(&app).and_then(|path| settings::read(&path)),
        api_keys: keychain::all(),
    }
}

fn filter_env(vars: impl Iterator<Item = (String, String)>) -> HashMap<String, String> {
    vars.filter(|(key, _)| key.starts_with(PREFIX) || EXTRA_KEYS.contains(&key.as_str()))
        .collect()
}

/// `.env.local` in `dir` or its parent (`tauri dev` runs from `src-tauri/`).
fn find_dotenv(dir: &Path) -> Option<PathBuf> {
    [Some(dir), dir.parent()]
        .into_iter()
        .flatten()
        .map(|d| d.join(".env.local"))
        .find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_llm_variables() {
        let vars = [
            ("FLOW_LLM_MODEL", "llama3.2"),
            ("ANTHROPIC_API_KEY", "k"),
            ("HOME", "/Users/x"),
            ("FLOW_OTHER", "y"),
        ]
        .map(|(k, v)| (k.to_string(), v.to_string()));
        let env = filter_env(vars.into_iter());
        assert_eq!(env.len(), 2);
        assert_eq!(
            env.get("FLOW_LLM_MODEL").map(String::as_str),
            Some("llama3.2")
        );
        assert!(env.contains_key("ANTHROPIC_API_KEY"));
    }

    #[test]
    fn finds_dotenv_in_dir_or_parent() {
        let root = std::env::temp_dir().join(format!("flow-llm-env-{}", std::process::id()));
        let child = root.join("src-tauri");
        std::fs::create_dir_all(&child).unwrap();
        assert_eq!(find_dotenv(&child), None);

        std::fs::write(root.join(".env.local"), "FLOW_LLM_MODEL=x\n").unwrap();
        assert_eq!(find_dotenv(&child), Some(root.join(".env.local")));

        std::fs::write(child.join(".env.local"), "").unwrap();
        assert_eq!(find_dotenv(&child), Some(child.join(".env.local")));

        std::fs::remove_dir_all(&root).unwrap();
    }
}
