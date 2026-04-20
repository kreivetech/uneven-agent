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
        pub model:       ModelWeights,
        pub tokenizer:   Tokenizer,
        pub device:      Device,
        pub device_name: String,
        pub eos_token:   u32,
    }

    /// Priority: CUDA → Metal → CPU.
    /// Tries each backend at runtime; the first that initialises wins.
    /// Falls back to CPU on any hardware or driver error.
    pub fn select_device() -> Device {
        #[cfg(feature = "cuda")]
        {
            match Device::new_cuda(0) {
                Ok(d) => {
                    tracing::info!("Inference: selected CUDA device 0");
                    return d;
                }
                Err(e) => tracing::warn!("Inference: CUDA init failed ({e}), trying next"),
            }
        }

        #[cfg(feature = "metal")]
        {
            match Device::new_metal(0) {
                Ok(d) => {
                    tracing::info!("Inference: selected Metal device 0");
                    return d;
                }
                Err(e) => tracing::warn!("Inference: Metal init failed ({e}), trying next"),
            }
        }

        tracing::info!("Inference: selected CPU");
        Device::Cpu
    }

    pub fn device_label(d: &Device) -> String {
        match d {
            Device::Cpu => "CPU".to_string(),
            // CUDA/Metal variants only exist when their respective features are
            // compiled in; we always select device 0, so ":0" is always correct.
            #[cfg(feature = "cuda")]
            Device::Cuda(_) => "CUDA:0".to_string(),
            #[cfg(feature = "metal")]
            Device::Metal(_) => "Metal:0".to_string(),
            #[allow(unreachable_patterns)]
            _ => "GPU".to_string(),
        }
    }

    /// Returns true for errors that indicate the device ran out of memory.
    pub fn is_oom(e: &anyhow::Error) -> bool {
        let s = e.to_string().to_lowercase();
        s.contains("out of memory")
            || s.contains("insufficient memory")
            || s.contains("cuda error")
            || s.contains("metal error")
            || s.contains("oom")
    }

    pub fn try_load_on_device(model_name: &str, device: Device) -> anyhow::Result<LlamaState> {
        let device_name = device_label(&device);

        // Model file
        let model_path = format!("./models/{model_name}.gguf");
        tracing::info!("Inference: loading GGUF from {model_path} on {device_name}");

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

        Ok(LlamaState { model, tokenizer, device, device_name, eos_token })
    }

    /// Load model with automatic device selection (CUDA → Metal → CPU).
    /// If the preferred device fails (e.g. OOM), falls back to CPU automatically.
    pub fn try_load(model_name: &str) -> anyhow::Result<LlamaState> {
        let device = select_device();
        let is_cpu = matches!(device, Device::Cpu);

        match try_load_on_device(model_name, device) {
            Ok(state) => Ok(state),
            Err(e) if !is_cpu => {
                tracing::warn!(
                    "Inference: failed to load on GPU ({e}), falling back to CPU"
                );
                try_load_on_device(model_name, Device::Cpu)
            }
            Err(e) => Err(e),
        }
    }

    /// Generate text from `prompt`. Returns `(full_text, tokens_generated)`.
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
    ) -> anyhow::Result<(String, usize)> {
        let encoding = state.tokenizer
            .encode(prompt, true)
            .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

        let mut tokens: Vec<u32> = encoding.get_ids().to_vec();

        // ── Context-window guard ──────────────────────────────────────────────
        let max_prompt_tokens = p.max_context.saturating_sub(p.max_tokens);
        if tokens.len() > max_prompt_tokens {
            let excess = tokens.len() - max_prompt_tokens;
            tokens.drain(..excess);
            tracing::warn!(
                "Inference: prompt truncated by {} tokens to fit max_context={}",
                excess, p.max_context
            );
        }

        tokens.reserve(p.max_tokens);
        let mut generated: Vec<u32> = Vec::with_capacity(p.max_tokens);

        // ── Logits processor ─────────────────────────────────────────────────
        // as_nanos() uses full nanosecond timestamp for better seed entropy.
        // subsec_nanos() only gives sub-second bits — correlated for fast
        // consecutive calls.
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos() as u64;
        let temp_opt = if p.temperature < 1e-7 { None } else { Some(p.temperature) };
        let mut logits_processor = LogitsProcessor::new(seed, temp_opt, p.top_p);

        for step in 0..p.max_tokens {
            if INTERRUPT.load(Ordering::SeqCst) {
                tracing::warn!("Inference: generation interrupted");
                break;
            }

            let context_start = if step == 0 { 0 } else { tokens.len() - 1 };
            let input_slice = &tokens[context_start..];
            let pos = context_start;

            let input = Tensor::new(input_slice, &state.device)?.unsqueeze(0)?;
            let logits = state.model.forward(&input, pos)?;

            let last_logits = {
                let l = logits.squeeze(0)?;
                if l.dims().len() == 2 {
                    l.get(l.dim(0)? - 1)?
                } else {
                    l
                }
            };

            let last_logits = if p.repeat_penalty != 1.0 && !generated.is_empty() {
                let start = generated.len().saturating_sub(32);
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

        Ok((text, generated.len()))
    }

    /// Generate text from `prompt`, invoking `on_token` for each piece as it is
    /// produced. Returns `(full_text, tokens_generated)`.
    pub fn generate_streaming(
        state: &mut LlamaState,
        prompt: &str,
        p: &super::GenerateParams,
        on_token: &impl Fn(String),
        cancelled: &std::sync::atomic::AtomicBool,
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
            .as_nanos() as u64;
        let temp_opt = if p.temperature < 1e-7 { None } else { Some(p.temperature) };
        let mut logits_processor = LogitsProcessor::new(seed, temp_opt, p.top_p);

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
                let start = generated.len().saturating_sub(32);
                apply_repeat_penalty(&last_logits, p.repeat_penalty, &generated[start..])?
            } else {
                last_logits
            };

            let next = logits_processor.sample(&last_logits)?;
            if next == state.eos_token { break; }

            tokens.push(next);
            generated.push(next);

            if let Ok(full) = state.tokenizer.decode(&generated, true) {
                if full.len() > prev_text_len && full.is_char_boundary(prev_text_len) {
                    let piece = full[prev_text_len..].to_string();
                    prev_text_len = full.len();
                    // Do not invoke the callback after JS-side cancellation —
                    // avoids delivering tokens to a timed-out / GC'd receiver.
                    if !piece.is_empty() && !cancelled.load(Ordering::Relaxed) {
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

/// Atomic flag for `is_model_loaded` — avoids the unreliable `try_read` pattern.
/// Updated inside the LLAMA lock so it stays consistent with `LOADED_MODEL`.
static MODEL_LOADED: Lazy<AtomicBool> =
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
                let device_name = state.device_name.clone();
                // Update LLAMA, LOADED_MODEL, and MODEL_LOADED atomically inside
                // the LLAMA lock to prevent inconsistency with concurrent unload_model.
                let mut guard = LLAMA.lock().await;
                *guard = Some(state);
                let mut current = LOADED_MODEL.write().await;
                *current = Some(model_name.to_string());
                MODEL_LOADED.store(true, Ordering::Release);
                tracing::info!("Inference: model '{model_name}' ready on {device_name}");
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
/// Returns `(generated_text, tokens_generated)`.
///
/// The interrupt flag is reset at the start of each call so a previous
/// `interrupt()` does not silently break the next generation.
/// If the GPU runs out of memory mid-inference, the model is automatically
/// reloaded on CPU and the generation is retried.
pub async fn run_inference(
    prompt: &str,
    max_tokens: usize,
    temperature: f64,
    top_p: Option<f64>,
    repeat_penalty: f32,
    max_context: usize,
) -> Result<(String, usize), UnevenError> {
    INTERRUPT.store(false, Ordering::SeqCst);

    tracing::info!(
        "Inference: prompt_len={} max_tokens={} temperature={} repeat_penalty={}",
        prompt.len(), max_tokens, temperature, repeat_penalty
    );

    let params = GenerateParams { max_tokens, temperature, top_p, repeat_penalty, max_context };

    #[cfg(feature = "llm")]
    {
        // Take the LlamaState out of the mutex — LLAMA holds None during inference,
        // releasing the lock so unload / status queries are never blocked for minutes.
        let state_opt = {
            let mut guard = LLAMA.lock().await;
            guard.take()
        };

        if let Some(mut state) = state_opt {
            // Blocking inference — LLAMA mutex is free the entire time.
            let result = tokio::task::block_in_place(|| candle_infer::generate(&mut state, prompt, &params));

            match result {
                Ok(r) => {
                    *LLAMA.lock().await = Some(state);
                    return Ok(r);
                }
                Err(e) if candle_infer::is_oom(&e) => {
                    // GPU OOM — discard the GPU state, reload on CPU, retry once.
                    drop(state);
                    let model_name = LOADED_MODEL.read().await.clone().unwrap_or_default();
                    tracing::warn!("Inference: OOM on GPU, reloading '{model_name}' on CPU for retry");
                    match candle_infer::try_load_on_device(&model_name, candle_core::Device::Cpu) {
                        Ok(mut cpu_state) => {
                            let retry = tokio::task::block_in_place(|| {
                                candle_infer::generate(&mut cpu_state, prompt, &params)
                            });
                            *LLAMA.lock().await = Some(cpu_state);
                            return retry.map_err(|e| UnevenError::LlmError(
                                format!("CPU fallback generation failed: {e}")
                            ));
                        }
                        Err(e) => return Err(UnevenError::LlmError(
                            format!("CPU fallback load failed: {e}")
                        )),
                    }
                }
                Err(e) => {
                    *LLAMA.lock().await = Some(state);
                    return Err(UnevenError::LlmError(format!("Generation failed: {e}")));
                }
            }
        }
    }

    Err(UnevenError::LlmError(
        "No local model loaded. Run `uneven init` or set provider to \
         'claude', 'openai', 'gemini', or 'ollama' in uneven.config.ts."
            .to_string(),
    ))
}

/// Run streaming text generation on the currently-loaded model.
///
/// The interrupt flag is reset at the start of each call — same guarantee
/// as `run_inference`. On GPU OOM, the model is reloaded on CPU and the
/// full generation restarts from the beginning on that device.
pub async fn run_inference_streaming(
    prompt: &str,
    max_tokens: usize,
    temperature: f64,
    top_p: Option<f64>,
    repeat_penalty: f32,
    max_context: usize,
    on_token: impl Fn(String) + Send + 'static,
) -> Result<(String, usize), UnevenError> {
    INTERRUPT.store(false, Ordering::SeqCst);

    tracing::info!(
        "Inference(stream): prompt_len={} max_tokens={} temperature={} repeat_penalty={}",
        prompt.len(), max_tokens, temperature, repeat_penalty
    );

    let params = GenerateParams { max_tokens, temperature, top_p, repeat_penalty, max_context };

    #[cfg(feature = "llm")]
    {
        // Same take-then-release pattern as run_inference.
        let state_opt = {
            let mut guard = LLAMA.lock().await;
            guard.take()
        };

        if let Some(mut state) = state_opt {
            // INTERRUPT doubles as the per-call cancellation flag for on_token —
            // already set to false above, so a fresh generation always starts clean.
            let result = tokio::task::block_in_place(|| {
                candle_infer::generate_streaming(&mut state, prompt, &params, &on_token, &INTERRUPT)
            });

            match result {
                Ok(r) => {
                    *LLAMA.lock().await = Some(state);
                    return Ok(r);
                }
                Err(e) if candle_infer::is_oom(&e) => {
                    drop(state);
                    let model_name = LOADED_MODEL.read().await.clone().unwrap_or_default();
                    tracing::warn!("Inference(stream): OOM on GPU, reloading '{model_name}' on CPU for retry");
                    match candle_infer::try_load_on_device(&model_name, candle_core::Device::Cpu) {
                        Ok(mut cpu_state) => {
                            let retry = tokio::task::block_in_place(|| {
                                candle_infer::generate_streaming(&mut cpu_state, prompt, &params, &on_token, &INTERRUPT)
                            });
                            *LLAMA.lock().await = Some(cpu_state);
                            return retry.map_err(|e| UnevenError::LlmError(
                                format!("CPU fallback streaming failed: {e}")
                            ));
                        }
                        Err(e) => return Err(UnevenError::LlmError(
                            format!("CPU fallback load failed: {e}")
                        )),
                    }
                }
                Err(e) => {
                    *LLAMA.lock().await = Some(state);
                    return Err(UnevenError::LlmError(format!("Streaming generation failed: {e}")));
                }
            }
        }
    }

    Err(UnevenError::LlmError(
        "No local model loaded. Run `uneven init` or set provider to \
         'claude', 'openai', 'gemini', or 'ollama' in uneven.config.ts."
            .to_string(),
    ))
}

/// Returns true when a local model is loaded and ready for inference.
///
/// Reads an `AtomicBool` kept in sync with `LOADED_MODEL` — avoids the
/// `try_read().unwrap_or(false)` pattern that returned false under write contention.
pub fn is_model_loaded() -> bool {
    MODEL_LOADED.load(Ordering::Acquire)
}

/// Returns the name of the currently-loaded model, or `None` if no model is loaded.
pub fn loaded_model_name() -> Option<String> {
    LOADED_MODEL
        .try_read()
        .ok()
        .and_then(|g| g.clone())
}

/// Drop the local LLaMA model from memory.
///
/// `LOADED_MODEL` and `MODEL_LOADED` are cleared while still holding the
/// LLAMA lock to prevent a window where `is_model_loaded()` returns true
/// but `LLAMA` is already `None`.
pub async fn unload_model() {
    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        *guard = None;
        let mut current = LOADED_MODEL.write().await;
        *current = None;
        MODEL_LOADED.store(false, Ordering::Release);
    }

    #[cfg(not(feature = "llm"))]
    {
        let mut current = LOADED_MODEL.write().await;
        *current = None;
        MODEL_LOADED.store(false, Ordering::Release);
    }

    tracing::info!("Inference: local model unloaded from memory");
}

/// Set the interrupt flag to stop current inference safely.
///
/// The flag is automatically reset at the start of the next `run_inference`
/// or `run_inference_streaming` call, so manual `reset_interrupt()` is only
/// needed if you want to cancel without immediately starting a new generation.
pub fn interrupt() {
    INTERRUPT.store(true, Ordering::SeqCst);
}

/// Reset the interrupt flag to allow new inference.
pub fn reset_interrupt() {
    INTERRUPT.store(false, Ordering::SeqCst);
}

/// Returns the name of the device the currently-loaded model is running on.
/// Returns "none" when no model is loaded.
pub fn active_device_name() -> String {
    #[cfg(feature = "llm")]
    if let Ok(guard) = LLAMA.try_lock() {
        if let Some(state) = guard.as_ref() {
            return state.device_name.clone();
        }
    }
    if LOADED_MODEL.try_read().ok().and_then(|g| g.clone()).is_some() {
        return "CPU".to_string(); // loaded but llm feature not compiled
    }
    "none".to_string()
}
