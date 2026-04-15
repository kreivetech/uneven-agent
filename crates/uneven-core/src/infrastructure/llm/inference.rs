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

// ─── Generation parameters ────────────────────────────────────────────────────

/// Parameters controlling a single generation pass.
///
/// Passed by reference to `generate` and `generate_streaming` to avoid
/// exceeding clippy's `too_many_arguments` limit and to make call sites
/// self-documenting.
pub struct GenerateParams {
    pub max_tokens:     usize,
    pub temperature:    f64,
    pub top_p:          Option<f64>,
    pub repeat_penalty: f32,
    pub max_context:    usize,
}

// ─── Candle inference (feature = "llm") ──────────────────────────────────────

#[cfg(feature = "llm")]
mod candle_infer {
    use candle_core::{Device, Tensor};
    use candle_core::quantized::gguf_file;
    use candle_transformers::models::quantized_llama::ModelWeights;
    use candle_transformers::generation::LogitsProcessor;
    use candle_transformers::utils::apply_repeat_penalty;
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

    /// Generate text from `prompt`.
    ///
    /// * `temperature` — 0.0 = greedy argmax (fastest, deterministic);
    ///   0.6–0.8 = mild sampling (more natural).
    /// * `top_p` — nucleus sampling threshold; `None` disables it.
    /// * `repeat_penalty` — values > 1.0 penalise recently-seen tokens,
    ///   reducing loops.  1.1 is a safe default; 1.0 disables the penalty.
    /// * `max_context` — hard cap on prompt + output tokens.  Prompts
    ///   longer than `max_context - max_tokens` are truncated from the left
    ///   (most-recent tokens kept).
    pub fn generate(
        state: &mut LlamaState,
        prompt: &str,
        p: &super::GenerateParams,
    ) -> anyhow::Result<String> {
        let encoding = state.tokenizer
            .encode(prompt, true)
            .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

        let mut tokens: Vec<u32> = encoding.get_ids().to_vec();

        // ── Context-window guard ──────────────────────────────────────────────
        // Keep at most (max_context - max_tokens) prompt tokens.
        // Truncate from the left so the most recent context is preserved.
        let max_prompt_tokens = p.max_context.saturating_sub(p.max_tokens);
        if tokens.len() > max_prompt_tokens {
            let excess = tokens.len() - max_prompt_tokens;
            tokens.drain(..excess);
            tracing::warn!(
                "Inference: prompt truncated by {} tokens to fit max_context={}",
                excess, p.max_context
            );
        }

        // Pre-allocate space for the generated tokens — avoids log(n) reallocations
        tokens.reserve(p.max_tokens);
        let mut generated: Vec<u32> = Vec::with_capacity(p.max_tokens);

        // ── Logits processor ─────────────────────────────────────────────────
        // temperature = 0 → Sampling::ArgMax (greedy, identical to previous behaviour)
        // temperature > 0 → temperature / top-p sampling
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .subsec_nanos() as u64;
        let temp_opt = if p.temperature < 1e-7 { None } else { Some(p.temperature) };
        let mut logits_processor = LogitsProcessor::new(seed, temp_opt, p.top_p);

        for step in 0..p.max_tokens {
            if INTERRUPT.load(Ordering::SeqCst) {
                tracing::warn!("Inference: generation interrupted");
                break;
            }

            // Step 0: feed the full prompt so the KV-cache is populated.
            // Steps 1+: feed only the last generated token at its position.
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

            // ── Repetition penalty ────────────────────────────────────────────
            // Apply to the most recent 64 generated tokens.  Penalising the full
            // prompt would make the model avoid re-using the user's own vocabulary,
            // so we limit the window to generated output only.
            let last_logits = if p.repeat_penalty != 1.0 && !generated.is_empty() {
                let start = generated.len().saturating_sub(64);
                apply_repeat_penalty(&last_logits, p.repeat_penalty, &generated[start..])?
            } else {
                last_logits
            };

            let next = logits_processor.sample(&last_logits)?;

            if next == state.eos_token { break; }

            tokens.push(next);
            generated.push(next);
        }

        let text = state.tokenizer
            .decode(&generated, true)
            .map_err(|e| anyhow::anyhow!("Decode: {e}"))?;

        Ok(text)
    }

    /// Generate text from `prompt`, invoking `on_token` for each piece as it is
    /// produced. Uses the same generation loop as `generate` so all parameters
    /// have identical semantics.
    ///
    /// Each call to `on_token` receives the incremental text suffix since the
    /// previous call. Decoding is done on the full `generated` slice each step
    /// and the new suffix is taken — this correctly handles multi-byte tokens
    /// and BPE subword boundaries.
    ///
    /// Returns `(full_text, tokens_generated)`.
    pub fn generate_streaming(
        state: &mut LlamaState,
        prompt: &str,
        p: &super::GenerateParams,
        on_token: impl Fn(String),
    ) -> anyhow::Result<(String, usize)> {
        let encoding = state.tokenizer
            .encode(prompt, true)
            .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

        let mut tokens: Vec<u32> = encoding.get_ids().to_vec();

        let max_prompt_tokens = p.max_context.saturating_sub(p.max_tokens);
        if tokens.len() > max_prompt_tokens {
            let excess = tokens.len() - max_prompt_tokens;
            tokens.drain(..excess);
            tracing::warn!(
                "Inference(stream): prompt truncated by {} tokens to fit max_context={}",
                excess, p.max_context
            );
        }

        tokens.reserve(p.max_tokens);
        let mut generated: Vec<u32> = Vec::with_capacity(p.max_tokens);

        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .subsec_nanos() as u64;
        let temp_opt = if p.temperature < 1e-7 { None } else { Some(p.temperature) };
        let mut logits_processor = LogitsProcessor::new(seed, temp_opt, p.top_p);

        // Byte offset into the decoded string up to the previous step.
        // Taking `full[prev_len..]` gives the incremental piece without
        // needing a separate per-token decode, which handles multi-byte
        // characters and BPE edge cases correctly.
        let mut prev_text_len: usize = 0;

        for step in 0..p.max_tokens {
            if INTERRUPT.load(Ordering::SeqCst) {
                tracing::warn!("Inference(stream): generation interrupted");
                break;
            }

            let context_start = if step == 0 { 0 } else { tokens.len() - 1 };
            let input_slice = &tokens[context_start..];
            let pos = context_start;

            let input = Tensor::new(input_slice, &state.device)?.unsqueeze(0)?;
            let logits = state.model.forward(&input, pos)?;

            let last_logits = {
                let l = logits.squeeze(0)?;
                if l.dims().len() == 2 { l.get(l.dim(0)? - 1)? } else { l }
            };

            let last_logits = if p.repeat_penalty != 1.0 && !generated.is_empty() {
                let start = generated.len().saturating_sub(64);
                apply_repeat_penalty(&last_logits, p.repeat_penalty, &generated[start..])?
            } else {
                last_logits
            };

            let next = logits_processor.sample(&last_logits)?;
            if next == state.eos_token { break; }

            tokens.push(next);
            generated.push(next);

            // Decode full generated slice and extract the new suffix.
            // Skips emission if the boundary is not on a valid char boundary
            // (can happen with partial multi-byte sequences mid-token).
            if let Ok(full) = state.tokenizer.decode(&generated, true) {
                if full.len() > prev_text_len && full.is_char_boundary(prev_text_len) {
                    let piece = full[prev_text_len..].to_string();
                    prev_text_len = full.len();
                    if !piece.is_empty() {
                        on_token(piece);
                    }
                }
            }
        }

        let full_text = state.tokenizer
            .decode(&generated, true)
            .map_err(|e| anyhow::anyhow!("Decode: {e}"))?;

        Ok((full_text, generated.len()))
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
///
/// * `temperature`    — 0.0 = greedy; 0.7 = mild sampling
/// * `top_p`          — nucleus sampling threshold (None = off)
/// * `repeat_penalty` — 1.0 = off; 1.1 = mild penalty (recommended default)
/// * `max_context`    — sliding-window size in tokens; prompt is trimmed when
///   it would exceed `max_context - max_tokens`
pub async fn run_inference(
    prompt: &str,
    max_tokens: usize,
    temperature: f64,
    top_p: Option<f64>,
    repeat_penalty: f32,
    max_context: usize,
) -> Result<String, UnevenError> {
    tracing::info!(
        "Inference: prompt_len={} max_tokens={} temperature={} repeat_penalty={}",
        prompt.len(), max_tokens, temperature, repeat_penalty
    );

    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        if let Some(state) = guard.as_mut() {
            // candle_infer::generate is CPU-bound and synchronous. block_in_place
            // signals tokio to move pending tasks off this thread while we run,
            // preventing executor starvation without spawning a new thread.
            return tokio::task::block_in_place(|| {
                candle_infer::generate(
                    state, prompt,
                    &GenerateParams { max_tokens, temperature, top_p, repeat_penalty, max_context },
                )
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

/// Run streaming text generation on the currently-loaded model.
///
/// Calls `on_token` with each incremental piece of text as it is produced.
/// Returns `(full_text, tokens_generated)` when generation completes.
///
/// `on_token` must be `Fn` (not `FnOnce`) — it is called once per token
/// step. Being `Send + 'static` allows it to be moved into `block_in_place`.
pub async fn run_inference_streaming(
    prompt: &str,
    max_tokens: usize,
    temperature: f64,
    top_p: Option<f64>,
    repeat_penalty: f32,
    max_context: usize,
    on_token: impl Fn(String) + Send + 'static,
) -> Result<(String, usize), UnevenError> {
    tracing::info!(
        "Inference(stream): prompt_len={} max_tokens={} temperature={} repeat_penalty={}",
        prompt.len(), max_tokens, temperature, repeat_penalty
    );

    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        if let Some(state) = guard.as_mut() {
            return tokio::task::block_in_place(|| {
                candle_infer::generate_streaming(
                    state, prompt,
                    &GenerateParams { max_tokens, temperature, top_p, repeat_penalty, max_context },
                    on_token,
                )
            })
            .map_err(|e| UnevenError::LlmError(format!("Streaming generation failed: {e}")));
        }
    }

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
