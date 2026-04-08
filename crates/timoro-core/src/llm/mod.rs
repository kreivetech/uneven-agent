//! LLM orchestrator module
//!
//! Handles local and external LLM inference, embedding generation,
//! and routing between different providers.

pub mod inference;
pub mod embeddings;
pub mod providers;

use crate::error::TimoroError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LlmResponse {
    pub content: String,
    pub tokens_used: usize,
    pub model: String,
}

/// Initialize LLM module.
///
/// Always initializes the embedding model (small, always needed for semantic
/// search). Only loads the local LLaMA model when `provider == "local"`.
/// For API providers (claude, openai, gemini, ollama) the local model is
/// never loaded, keeping RAM usage below 512 MB.
pub async fn init(provider: &str) -> Result<(), TimoroError> {
    tracing::info!("Initializing LLM module (provider={})", provider);

    // Always initialize the embedding model (gracefully degrades if files missing)
    embeddings::init_embeddings().await?;

    if provider == "local" {
        // Load local LLaMA model — warn gracefully if file not downloaded yet
        match inference::load_model("llama-3.2-1b-q8").await {
            Ok(()) => tracing::info!("LLM: local inference model loaded"),
            Err(TimoroError::LlmError(ref msg)) if msg.contains("not found") => {
                tracing::warn!(
                    "LLM: local model not found — \
                     run `timoro init` to download it."
                );
            }
            Err(e) => return Err(e),
        }
    } else {
        // API provider — ensure no local model is hogging RAM
        inference::unload_model().await;
        tracing::info!("LLM: provider='{}' — local model not loaded", provider);
    }

    Ok(())
}

/// Unload the local model from memory (e.g. after switching to an API provider)
pub async fn unload_local_model() {
    inference::unload_model().await;
}

/// Return true if local inference is available (model loaded)
pub fn is_local_inference_ready() -> bool {
    inference::is_model_loaded()
}

/// Return true if real BERT embeddings are active
pub fn is_real_embeddings_ready() -> bool {
    embeddings::is_real_model_loaded()
}

/// Generate embedding for text ({EMBEDDING_DIM}-dim)
pub async fn embed(text: &str) -> Result<Vec<f32>, TimoroError> {
    tracing::debug!("Embedding: text len={}", text.len());
    embeddings::generate_embedding(text).await
}

/// Batch generate embeddings for multiple texts
pub async fn batch_embed(texts: Vec<&str>) -> Result<Vec<Vec<f32>>, TimoroError> {
    tracing::info!("Batch embedding {} texts", texts.len());
    embeddings::batch_embed(texts).await
}

/// Run inference on LLM
///
/// Returns LlmResponse with generated content
pub async fn infer(prompt: &str) -> Result<LlmResponse, TimoroError> {
    tracing::info!("Running LLM inference (prompt len={})", prompt.len());

    // Run inference with default model and max_tokens=512
    let content = inference::run_inference(prompt, 512).await?;

    Ok(LlmResponse {
        content,
        tokens_used: 512,
        model: "llama-3.2-1b".to_string(),
    })
}

/// Run inference with custom parameters
pub async fn infer_with_params(
    prompt: &str,
    max_tokens: usize,
    model: &str,
) -> Result<LlmResponse, TimoroError> {
    tracing::info!(
        "Running LLM inference with params: model={}, max_tokens={}",
        model,
        max_tokens
    );

    // Load model if different from default — warn if not found
    match inference::load_model(model).await {
        Ok(()) => {}
        Err(TimoroError::LlmError(ref msg)) if msg.contains("not found") => {
            tracing::warn!("Model '{}' not found — using stub inference", model);
        }
        Err(e) => return Err(e),
    }

    let content = inference::run_inference(prompt, max_tokens).await?;

    Ok(LlmResponse {
        content,
        tokens_used: max_tokens,
        model: model.to_string(),
    })
}
