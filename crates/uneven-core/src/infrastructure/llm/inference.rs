//! Local LLM inference — Candle quantized LLaMA (GGUF)
//!
//! Loads a GGUF-quantized LLaMA model from disk and runs text generation.
//! Falls back to a clear error message when no model file is found, guiding
//! the user to run `uneven init` or configure an external provider.
//!
//! Expected files (created by `uneven init`):
//!   ./models/{model_name}.gguf
//!   ./models/{model_name}-tokenizer.json

use crate::UnevenError;
use once_cell::sync::Lazy;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::RwLock;

// ─── Candle inference (feature = "llm") ──────────────────────────────────────

#[cfg(feature = "llm")]
mod candle_infer {
    use candle_core::{Device, Tensor};
    use candle_core::quantized::gguf_file;
    use candle_transformers::models::quantized_llama::ModelWeights;
    use tokenizers::Tokenizer;
    use std::sync::atomic::Ordering;
    use super::INTERRUPT;

    pub struct LlamaState {
        pub model:     ModelWeights,
        pub tokenizer: Tokenizer,
        pub device:    Device,
        pub eos_token: u32,
    }

    pub fn try_load(model_name: &str) -> anyhow::Result<LlamaState> {
        let device = Device::Cpu;

        // Model file
        let model_path = format!("./models/{model_name}.gguf");
        tracing::info!("Inference: loading GGUF from {model_path}");

        let mut file = std::fs::File::open(&model_path)
            .map_err(|e| anyhow::anyhow!("Cannot open {model_path}: {e}"))?;

        let content = gguf_file::Content::read(&mut file)
            .map_err(|e| anyhow::anyhow!("GGUF read failed: {e}"))?;

        // Extract EOS token id from GGUF metadata before consuming content
        let eos_from_gguf = content.metadata.get("tokenizer.ggml.eos_token_id")
            .and_then(|v| match v {
                gguf_file::Value::U32(n) => Some(*n),
                gguf_file::Value::I32(n) => Some(*n as u32),
                _ => None,
            });

        let model = ModelWeights::from_gguf(content, &mut file, &device)
            .map_err(|e| anyhow::anyhow!("ModelWeights::from_gguf failed: {e}"))?;

        // Tokenizer — prefer tokenizer.json, fall back gracefully
        let tokenizer_path = format!("./models/{model_name}-tokenizer.json");
        let tokenizer = Tokenizer::from_file(&tokenizer_path)
            .map_err(|e| anyhow::anyhow!(
                "Tokenizer not found at {tokenizer_path}: {e}\n\
                 Run `uneven init` to download it, or manually place tokenizer.json there."
            ))?;

        // EOS: prefer GGUF metadata, then tokenizer vocab lookup, then default
        let eos_token = eos_from_gguf
            .or_else(|| tokenizer.token_to_id("<|eot_id|>"))
            .or_else(|| tokenizer.token_to_id("<|end_of_text|>"))
            .or_else(|| tokenizer.token_to_id("</s>"))
            .unwrap_or(128009); // LLaMA 3 default eot_id

        Ok(LlamaState { model, tokenizer, device, eos_token })
    }

    pub fn generate(
        state: &mut LlamaState,
        prompt: &str,
        max_tokens: usize,
    ) -> anyhow::Result<String> {
        let encoding = state.tokenizer
            .encode(prompt, true)
            .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

        let mut tokens: Vec<u32> = encoding.get_ids().to_vec();
        let mut generated: Vec<u32> = Vec::with_capacity(max_tokens);
        let prompt_len = tokens.len();

        for step in 0..max_tokens {
            if INTERRUPT.load(Ordering::SeqCst) {
                tracing::warn!("Inference: generation interrupted");
                break;
            }

            // On first step feed full prompt; subsequent steps feed single new token
            let context_start = if step == 0 { 0 } else { tokens.len() - 1 };
            let input_slice = &tokens[context_start..];
            let pos = context_start;

            let input = Tensor::new(input_slice, &state.device)?.unsqueeze(0)?;
            let logits = state.model.forward(&input, pos)?;

            let last_logits = {
                let l = logits.squeeze(0)?; // [seq, vocab] or [vocab]
                if l.dims().len() == 2 {
                    l.get(l.dim(0)? - 1)? // [seq, vocab] → [vocab]
                } else {
                    l // already [vocab]
                }
            };

            // Greedy decode
            let next = last_logits
                .argmax(candle_core::D::Minus1)?
                .to_scalar::<u32>()?;

            if next == state.eos_token { break; }

            tokens.push(next);
            generated.push(next);
        }

        let _ = prompt_len; // suppress unused warning
        let text = state.tokenizer
            .decode(&generated, true)
            .map_err(|e| anyhow::anyhow!("Decode: {e}"))?;

        Ok(text)
    }
}

// ─── Global state ─────────────────────────────────────────────────────────────

#[cfg(feature = "llm")]
static LLAMA: Lazy<tokio::sync::Mutex<Option<candle_infer::LlamaState>>> =
    Lazy::new(|| tokio::sync::Mutex::new(None));

static LOADED_MODEL: Lazy<RwLock<Option<String>>> =
    Lazy::new(|| RwLock::new(None));

static INTERRUPT: Lazy<AtomicBool> =
    Lazy::new(|| AtomicBool::new(false));

// ─── Public API ───────────────────────────────────────────────────────────────

/// Load (or re-load) the LLaMA model from disk.
/// Safe to call multiple times — uses cached state if already loaded.
pub async fn load_model(model_name: &str, _threads: u32) -> Result<(), UnevenError> {
    // Note: RAYON_NUM_THREADS is only read during the first global pool init
    // (done in init_engine via rayon::ThreadPoolBuilder). Setting the env var
    // here has no effect after that point, so it is intentionally omitted.

    // Return early if the same model is already loaded
    {
        let current = LOADED_MODEL.read().await;
        if current.as_deref() == Some(model_name) {
            tracing::debug!("Inference: model '{model_name}' already loaded");
            return Ok(());
        }
    }

    tracing::info!("Inference: initializing model '{model_name}'");

    let model_path = format!("./models/{model_name}.gguf");
    if !std::path::Path::new(&model_path).exists() {
        return Err(UnevenError::LlmError(format!(
            "Model not found: {model_path}. \
             Run `uneven init` to download a model, \
             or configure an external provider (claude, openai, gemini, ollama)."
        )));
    }

    #[cfg(feature = "llm")]
    {
        match candle_infer::try_load(model_name) {
            Ok(state) => {
                let mut guard = LLAMA.lock().await;
                *guard = Some(state);
                let mut current = LOADED_MODEL.write().await;
                *current = Some(model_name.to_string());
                tracing::info!("Inference: model '{model_name}' ready");
            }
            Err(e) => {
                return Err(UnevenError::LlmError(format!(
                    "Failed to load model '{model_name}': {e}"
                )));
            }
        }
    }

    #[cfg(not(feature = "llm"))]
    return Err(UnevenError::LlmError(
        "LLM feature is disabled. Rebuild with feature 'llm'.".to_string()
    ));

    Ok(())
}

/// Run text generation on the currently-loaded model.
pub async fn run_inference(
    prompt: &str,
    max_tokens: usize,
) -> Result<String, UnevenError> {
    tracing::info!(
        "Inference: prompt_len={} max_tokens={}",
        prompt.len(),
        max_tokens
    );

    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        if let Some(state) = guard.as_mut() {
            // candle_infer::generate is CPU-bound and synchronous. block_in_place
            // signals tokio to move pending tasks off this thread while we run,
            // preventing executor starvation without spawning a new thread.
            return tokio::task::block_in_place(|| {
                candle_infer::generate(state, prompt, max_tokens)
            })
            .map_err(|e| UnevenError::LlmError(format!("Generation failed: {e}")));
        }
    }

    // No model loaded
    let current = LOADED_MODEL.read().await;
    if current.is_none() {
        return Err(UnevenError::LlmError(
            "No local model loaded. Run `uneven init` or set provider to \
             'claude', 'openai', 'gemini', or 'ollama' in uneven.config.ts."
                .to_string(),
        ));
    }

    Err(UnevenError::LlmError(
        "LLM feature not enabled in this build.".to_string()
    ))
}

/// Returns true when a local model is loaded and ready for inference
pub fn is_model_loaded() -> bool {
    LOADED_MODEL
        .try_read()
        .map(|g| g.is_some())
        .unwrap_or(false)
}

/// Drop the local LLaMA model from memory.
///
/// Call this when switching to an API provider so the loaded model stops
/// consuming RAM. Safe to call even if no model is currently loaded.
pub async fn unload_model() {
    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        *guard = None;
    }

    let mut current = LOADED_MODEL.write().await;
    *current = None;

    tracing::info!("Inference: local model unloaded from memory");
}

/// Set the interrupt flag to stop current inference safely
pub fn interrupt() {
    INTERRUPT.store(true, Ordering::SeqCst);
}

/// Reset the interrupt flag to allow new inference
pub fn reset_interrupt() {
    INTERRUPT.store(false, Ordering::SeqCst);
}
