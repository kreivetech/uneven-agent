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

/// Initialize LLM module
///
/// Loads default model if available. Gracefully skips if model file not found
/// (external provider will be used instead).
pub async fn init() -> Result<(), TimoroError> {
    tracing::info!("Initializing LLM module");

    // Try to load the default model — skip gracefully if not found
    match inference::load_model("llama-3.2-1b-q8").await {
        Ok(()) => tracing::info!("LLM module initialized with local model"),
        Err(TimoroError::LlmError(ref msg)) if msg.contains("not found") => {
            tracing::warn!("Local model not found — local inference unavailable. Use external provider.");
        }
        Err(e) => return Err(e),
    }

    Ok(())
}

/// Generate embeddings for text
///
/// Returns a 1024-dimensional vector
pub async fn embed(text: &str) -> Result<Vec<f32>, TimoroError> {
    tracing::debug!("Generating embedding for text (len={})", text.len());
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
