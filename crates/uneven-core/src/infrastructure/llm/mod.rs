//! LLM orchestrator module
//!
//! Handles local and external LLM inference, embedding generation,
//! and routing between different providers.

pub mod inference;
pub mod embeddings;
pub mod providers;

use crate::UnevenError;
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
pub async fn init(provider: &str, threads: u32) -> Result<(), UnevenError> {
    tracing::info!("Initializing LLM module (provider={}, threads={})", provider, threads);

    // Always initialize the embedding model (gracefully degrades if files missing)
    embeddings::init_embeddings().await?;

    if provider == "local" {
        // Load local LLaMA model — warn gracefully if file not downloaded yet
        match inference::load_model("llama-3.2-1b-q8", threads).await {
            Ok(()) => tracing::info!("LLM: local inference model loaded"),
            Err(UnevenError::LlmError(ref msg)) if msg.contains("not found") => {
                tracing::warn!(
                    "LLM: local model not found — \
                     run `uneven init` to download it."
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
pub async fn embed(text: &str) -> Result<Vec<f32>, UnevenError> {
    tracing::debug!("Embedding: text len={}", text.len());
    embeddings::generate_embedding(text).await
}

/// Batch generate embeddings for multiple texts
pub async fn batch_embed(texts: Vec<&str>) -> Result<Vec<Vec<f32>>, UnevenError> {
    tracing::info!("Batch embedding {} texts", texts.len());
    embeddings::batch_embed(texts).await
}

/// Run inference on LLM with conservative defaults.
///
/// Returns LlmResponse with generated content.
pub async fn infer(prompt: &str) -> Result<LlmResponse, UnevenError> {
    tracing::info!("Running LLM inference (prompt len={})", prompt.len());

    let content = inference::run_inference(
        prompt,
        512,
        0.0,        // greedy — deterministic
        None,       // top_p off
        1.1,        // mild repetition penalty
        2048,       // 2 k context window
    ).await?;

    Ok(LlmResponse {
        content,
        tokens_used: 512,
        model: "llama-3.2-1b".to_string(),
    })
}

/// Run inference with custom parameters.
///
/// * `temperature`    — 0.0 = greedy; 0.7 = mild sampling
/// * `repeat_penalty` — 1.0 = off; 1.1 = recommended default
/// * `max_context`    — context-window cap (tokens); 2048 is a safe default
pub async fn infer_with_params(
    prompt: &str,
    max_tokens: usize,
    model: &str,
    threads: u32,
    temperature: f64,
    repeat_penalty: f32,
    max_context: usize,
) -> Result<LlmResponse, UnevenError> {
    tracing::info!(
        "Running LLM inference with params: model={}, max_tokens={}, \
         threads={}, temperature={}, repeat_penalty={}, max_context={}",
        model, max_tokens, threads, temperature, repeat_penalty, max_context
    );

    // Load model if different from current — warn if not found
    match inference::load_model(model, threads).await {
        Ok(()) => {}
        Err(UnevenError::LlmError(ref msg)) if msg.contains("not found") => {
            tracing::warn!("Model '{}' not found — using stub inference", model);
        }
        Err(e) => return Err(e),
    }

    let content = inference::run_inference(
        prompt, max_tokens,
        temperature, None,
        repeat_penalty, max_context,
    ).await?;

    Ok(LlmResponse {
        content,
        tokens_used: max_tokens,
        model: model.to_string(),
    })
}

/// Run inference with custom parameters and per-token streaming callback.
///
/// Identical to `infer_with_params` except `on_token` is called for each
/// incremental piece of text as it is produced. Returns a complete
/// `LlmResponse` with the full text and actual tokens generated.
pub async fn infer_with_params_streaming(
    prompt: &str,
    max_tokens: usize,
    model: &str,
    threads: u32,
    temperature: f64,
    repeat_penalty: f32,
    max_context: usize,
    on_token: impl Fn(String) + Send + 'static,
) -> Result<LlmResponse, UnevenError> {
    tracing::info!(
        "Running streaming LLM inference: model={}, max_tokens={}, temperature={}",
        model, max_tokens, temperature
    );

    match inference::load_model(model, threads).await {
        Ok(()) => {}
        Err(UnevenError::LlmError(ref msg)) if msg.contains("not found") => {
            tracing::warn!("Model '{}' not found — streaming inference unavailable", model);
        }
        Err(e) => return Err(e),
    }

    let (content, tokens_used) = inference::run_inference_streaming(
        prompt, max_tokens,
        temperature, None,
        repeat_penalty, max_context,
        on_token,
    ).await?;

    Ok(LlmResponse {
        content,
        tokens_used,
        model: model.to_string(),
    })
}

/// Request an interrupt of the current local inference
pub fn interrupt_local_inference() {
    inference::interrupt();
}

/// Reset the interrupt flag
pub fn reset_local_interrupt() {
    inference::reset_interrupt();
}
