//! Local LLM inference module
//!
//! Powered by `infercraft`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use once_cell::sync::Lazy;
use tokio::sync::RwLock;

pub use infercraft::*;

static ACTIVE_SESSION: Lazy<RwLock<Option<infercraft::InferCraft>>> =
    Lazy::new(|| RwLock::new(None));

fn resolve_model_path(model_name: &str) -> PathBuf {
    let direct = Path::new(model_name);
    if direct.exists() {
        return direct.to_path_buf();
    }
    let file_name = if model_name.ends_with(".gguf") {
        model_name.to_string()
    } else {
        format!("{model_name}.gguf")
    };
    let global_dir = crate::infrastructure::utils::paths::global_models_dir();
    infercraft::set_models_dir(global_dir.clone());
    let global_candidate = global_dir.join(&file_name);
    if global_candidate.exists() {
        return global_candidate;
    }
    let cache_dir = infercraft::get_models_dir();
    let cache_candidate = cache_dir.join(&file_name);
    if cache_candidate.exists() {
        return cache_candidate;
    }
    global_candidate
}

fn to_chat_turns(history: Option<&[(String, String)]>) -> Option<Vec<infercraft::ChatTurn>> {
    history
        .filter(|h| !h.is_empty())
        .map(|turns| turns.iter().map(infercraft::ChatTurn::from).collect())
}

/// Signals an active local generation loop to stop early.
pub fn interrupt_inference() {
    infercraft::interrupt();
}

/// Loads a local GGUF model by name or path into an active [`InferCraft`] session.
pub async fn load_model(model_name: &str, threads: u32) -> Result<(), crate::UnevenError> {
    {
        let guard = ACTIVE_SESSION.read().await;
        if let Some(ref client) = *guard
            && client.model_name() == model_name
            && infercraft::is_model_loaded()
        {
            return Ok(());
        }
    }

    let model_path = resolve_model_path(model_name);
    let client = infercraft::InferCraft::load_with_threads(&model_path, threads).await?;
    *ACTIVE_SESSION.write().await = Some(client);
    Ok(())
}

/// Unloads the active local model session and clears all caches.
pub async fn unload_model() {
    let session = ACTIVE_SESSION.write().await.take();
    if let Some(client) = session {
        client.close().await;
    } else {
        infercraft::unload_model().await;
    }
}

/// Runs non-streaming local generation with automatic chat template and native history support.
pub async fn generate(
    prompt: &str,
    system_prompt: Option<&str>,
    history: Option<&[(String, String)]>,
    config: &infercraft::InferConfig,
) -> Result<(String, usize), crate::UnevenError> {
    let guard = ACTIVE_SESSION.read().await;
    let client = guard.as_ref().ok_or_else(|| {
        crate::UnevenError::ModelNotFound("Local model session is not loaded".to_string())
    })?;
    let turns = to_chat_turns(history);
    let content = client
        .generate(prompt, system_prompt, turns.as_deref(), config)
        .await?;
    let estimated_tokens = (content.len() as f64 / 4.0).ceil() as usize;
    Ok((content, estimated_tokens))
}

/// Runs streaming local generation with automatic chat template and native history support.
pub async fn generate_streaming(
    prompt: &str,
    system_prompt: Option<&str>,
    history: Option<&[(String, String)]>,
    config: &infercraft::InferConfig,
    on_token: impl Fn(String) + Send + Sync + 'static,
) -> Result<(String, usize), crate::UnevenError> {
    let guard = ACTIVE_SESSION.read().await;
    let client = guard.as_ref().ok_or_else(|| {
        crate::UnevenError::ModelNotFound("Local model session is not loaded".to_string())
    })?;
    let turns = to_chat_turns(history);
    let token_count = Arc::new(AtomicUsize::new(0));
    let token_count_cb = Arc::clone(&token_count);
    let content = client
        .generate_streaming(prompt, system_prompt, turns.as_deref(), config, move |piece| {
            token_count_cb.fetch_add(1, Ordering::Relaxed);
            on_token(piece);
        })
        .await?;
    Ok((content, token_count.load(Ordering::Relaxed)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_auto_unload_trigger() {
        MODEL_LOADED.store(true, std::sync::atomic::Ordering::Release);
        {
            let mut current = LOADED_MODEL.write().await;
            *current = Some("test-model".to_string());
        }
        unload_model().await;
        assert!(!is_model_loaded());
        assert!(loaded_model_name().is_none());
    }
}
