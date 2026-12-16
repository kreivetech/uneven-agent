//! LLM orchestrator module
//!
//! Handles local and external LLM inference, embedding generation,
//! and routing between different providers.

pub mod downloader;
pub mod embeddings;
pub mod history_manager;
pub mod inference;
pub mod pricing;
pub mod providers;

pub use downloader::{download_file, ensure_local_model_files, is_local_model_downloaded};

use crate::UnevenError;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};

pub static LLM_POOL: Lazy<std::sync::RwLock<Option<rayon::ThreadPool>>> =
    Lazy::new(|| std::sync::RwLock::new(None));

pub fn run_in_llm_pool<F, R>(f: F) -> R
where
    F: FnOnce() -> R + Send,
    R: Send,
{
    let guard = LLM_POOL.read().unwrap();
    if let Some(ref pool) = *guard {
        pool.install(f)
    } else {
        f()
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LlmResponse {
    pub content: String,
    pub prompt_tokens: usize,
    pub completion_tokens: usize,
    pub tokens_used: usize,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_requests: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_tokens: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_requests: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_tokens: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reset_requests: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reset_tokens: Option<f64>,
}

/// Parameters for a top-level inference call.
///
/// Passed by reference to `infer_with_params` and `infer_with_params_streaming`
/// to avoid exceeding clippy's `too_many_arguments` limit and to make call
/// sites self-documenting.
pub struct InferParams {
    pub model: String,
    pub threads: u32,
    pub max_tokens: usize,
    pub temperature: f64,
    pub repeat_penalty: f32,
    pub max_context: usize,
    pub grammar: Option<String>,
    pub provider: Option<String>,
    pub system: Option<String>,
    pub history: Option<Vec<(String, String)>>,
}

/// Returns the true native maximum output tokens supported by each provider and model.
pub fn get_default_max_output_tokens(provider: &str, model: &str) -> usize {
    let p = provider.to_lowercase();
    let m = model.to_lowercase();
    match p.as_str() {
        "gemini" => {
            if m.contains("4-")
                || m.contains("3.8")
                || m.contains("3.6")
                || m.contains("3.5")
                || m.contains("2.5")
                || m.contains("2.0")
            {
                65536
            } else {
                8192
            }
        }
        "anthropic" | "claude" => {
            if m.contains("5-2")
                || m.contains("5-5")
                || m.contains("5.")
                || m.contains("3-7")
                || m.contains("3.7")
                || m.contains("4")
            {
                64000
            } else if m.contains("3-5") || m.contains("3.5") {
                8192
            } else {
                4096
            }
        }
        "openai" => {
            if m.contains("o1") || m.contains("o3") {
                100000
            } else if m.contains("gpt-6") || m.contains("gpt-5") || m.contains("gpt-4o") {
                32768
            } else {
                4096
            }
        }
        "deepseek" => 8192,
        "groq" => 8192,
        "mistral" => 8192,
        "ollama" => 8192,
        "local" => 4096,
        _ => 8192,
    }
}


/// Computes a dynamic CPU thread cap from the host core count, reserving
/// headroom for the OS, UI, and iGPU (e.g., 4 cores -> 3, 8 cores -> 5).
pub fn dynamic_thread_cap(cpu_cores: usize, is_weak_system: bool) -> u32 {
    let cores = cpu_cores.max(1) as u32;
    let cap = (cores / 2 + 1).min(cores.saturating_sub(1).max(1));
    if is_weak_system {
        cap.min(3)
    } else {
        cap
    }
}

/// Initialize LLM module.
///
/// Only initializes the embedding model and the main local model when `provider == "local"`.
/// For API providers (claude, openai, gemini, ollama) local models (including BERT embeddings)
/// are never loaded, keeping RAM usage extremely low.
/// Clamp `threads` using the hardware detector and ensure `RAYON_NUM_THREADS` is set.
fn resolve_local_threads(threads: u32) -> u32 {
    let mut n = threads.max(1);
    let detector = crate::infrastructure::utils::hardware_detector::HardwareDetector::new();
    if let Ok(info) = detector.detect_system() {
        let cap = dynamic_thread_cap(info.cpu_cores, info.is_weak_system);
        n = n.min(cap);
    }
    if std::env::var_os("RAYON_NUM_THREADS").is_none() {
        unsafe { std::env::set_var("RAYON_NUM_THREADS", n.to_string()) };
    }
    n
}

pub async fn init(provider: &str, model: &str, threads: u32) -> Result<(), UnevenError> {
    let n = resolve_local_threads(threads);

    // Set RAYON_NUM_THREADS environment variable to the dynamic threads count
    unsafe { std::env::set_var("RAYON_NUM_THREADS", n.to_string()) };

    // Initialize custom LLM thread pool with the dynamic threads count
    match rayon::ThreadPoolBuilder::new()
        .num_threads(n as usize)
        .build()
    {
        Ok(pool) => {
            let mut guard = LLM_POOL.write().unwrap();
            *guard = Some(pool);
            tracing::info!("LLM: custom thread pool initialized with {} threads", n);
        }
        Err(e) => {
            tracing::error!("LLM: failed to build custom thread pool: {:?}", e);
        }
    }

    tracing::info!(
        "Initializing LLM module (provider={}, model={}, threads={})",
        provider,
        model,
        n
    );

    if provider == "local" {
        let model_owned = model.to_string();
        tokio::spawn(async move {
            inference::set_models_dir(crate::infrastructure::utils::paths::global_models_dir());
            embeddings::init_embeddings().await?;
            match inference::load_model(&model_owned, n).await {
                Ok(()) => tracing::info!("LLM: local model '{}' loaded", model_owned),
                Err(UnevenError::LlmError(ref msg)) if msg.contains("not found") => {
                    tracing::warn!(
                        "LLM: model '{}' not found — run `uneven init` to download it.",
                        model_owned
                    );
                }
                Err(e) => return Err(e),
            }
            Ok::<(), UnevenError>(())
        })
        .await
        .map_err(|e| UnevenError::LlmError(format!("LLM init task panicked: {e}")))??;
    } else {
        inference::unload_model().await;
        tracing::info!("LLM: provider='{}' — local model not loaded", provider);
    }

    Ok(())
}

/// Unload the local model and embedding weights from memory.
pub async fn unload_local_model() {
    inference::unload_model().await;
    embeddings::unload_embeddings();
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
    let text_owned = text.to_string();
    tokio::spawn(async move { embeddings::generate_embedding(&text_owned).await })
        .await
        .map_err(|e| UnevenError::LlmError(format!("Embedding task panicked: {e}")))?
}

/// Batch generate embeddings for multiple texts
pub async fn batch_embed(texts: Vec<&str>) -> Result<Vec<Vec<f32>>, UnevenError> {
    tracing::info!("Batch embedding {} texts", texts.len());
    let texts_owned: Vec<String> = texts.into_iter().map(|s| s.to_string()).collect();
    tokio::spawn(async move {
        let refs: Vec<&str> = texts_owned.iter().map(|s| s.as_str()).collect();
        embeddings::batch_embed(refs).await
    })
    .await
    .map_err(|e| UnevenError::LlmError(format!("Batch embedding task panicked: {e}")))?
}

/// Run inference on LLM with conservative defaults.
///
/// Returns LlmResponse with generated content.
pub async fn infer(prompt: &str) -> Result<LlmResponse, UnevenError> {
    tracing::info!("Running LLM inference (prompt len={})", prompt.len());

    let prompt_owned = prompt.to_string();
    let (content, tokens_used) = tokio::spawn(async move {
        let cfg = inference::InferConfig {
            max_tokens: None,
            temperature: 0.0, // greedy — deterministic
            top_p: None,
            repeat_penalty: 1.1,
            max_context: None,
            grammar: None,
            strip_thinking: false,
        };
        inference::generate(&prompt_owned, None, None, &cfg).await
    })
    .await
    .map_err(|e| UnevenError::LlmError(format!("Inference task panicked: {e}")))??;

    let model = inference::loaded_model_name().unwrap_or_else(|| "local".to_string());
    let prompt_tokens = (prompt.len() as f64 / 4.0).ceil() as usize;

    let project_root = crate::infrastructure::config::loader::find_project_root(None);
    let _ = pricing::register_call(&project_root, &model, prompt_tokens, tokens_used);

    Ok(LlmResponse {
        content,
        prompt_tokens,
        completion_tokens: tokens_used,
        tokens_used: prompt_tokens + tokens_used,
        model,
        remaining_requests: None,
        remaining_tokens: None,
        limit_requests: None,
        limit_tokens: None,
        reset_requests: None,
        reset_tokens: None,
    })
}

/// Run inference with custom parameters.
///
/// * `temperature`    — 0.0 = greedy; 0.7 = mild sampling
/// * `repeat_penalty` — 1.0 = off; 1.1 = recommended default
/// * `max_context`    — context-window cap (tokens); 2048 is a safe default
pub async fn infer_with_params(
    prompt: &str,
    params: &InferParams,
) -> Result<LlmResponse, UnevenError> {
    let provider_str = params
        .provider
        .clone()
        .unwrap_or_else(|| "local".to_string());
    let provider = providers::Provider::from_string(&provider_str)?;

    if provider != providers::Provider::Local {
        let resp = providers::route_inference(
            provider,
            &params.model,
            prompt,
            params.system.as_deref(),
            params.history.as_deref(),
            params.max_tokens,
            params.temperature,
        )
        .await?;
        let system_len = params.system.as_ref().map_or(0, |s| s.len());
        let prompt_tokens = resp
            .prompt_tokens
            .unwrap_or_else(|| ((prompt.len() + system_len) as f64 / 4.0).ceil() as usize);
        let completion_tokens = resp
            .completion_tokens
            .unwrap_or_else(|| (resp.content.len() as f64 / 4.0).ceil() as usize);

        let project_root = crate::infrastructure::config::loader::find_project_root(None);
        let _ = pricing::register_call(
            &project_root,
            &params.model,
            prompt_tokens,
            completion_tokens,
        );

        return Ok(LlmResponse {
            content: resp.content,
            prompt_tokens,
            completion_tokens,
            tokens_used: prompt_tokens + completion_tokens,
            model: params.model.clone(),
            remaining_requests: resp.remaining_requests,
            remaining_tokens: resp.remaining_tokens,
            limit_requests: resp.limit_requests,
            limit_tokens: resp.limit_tokens,
            reset_requests: resp.reset_requests,
            reset_tokens: resp.reset_tokens,
        });
    }

    tracing::info!(
        "Running LLM inference with params: model={}, max_tokens={}, \
         threads={}, temperature={}, repeat_penalty={}, max_context={}",
        params.model,
        params.max_tokens,
        params.threads,
        params.temperature,
        params.repeat_penalty,
        params.max_context
    );

    // Offload blocking local load_model + generate onto a Tokio worker thread
    // so callers on a LocalSet / block_on UI thread never freeze inside block_in_place.
    let prompt_owned = prompt.to_string();
    let model_owned = params.model.clone();
    let threads = resolve_local_threads(params.threads);
    let temperature = params.temperature;
    let repeat_penalty = params.repeat_penalty;
    let grammar_owned = params.grammar.clone();
    let system_owned = params.system.clone();
    let history_owned = params.history.clone();

    let (mut content, tokens_used) = tokio::spawn(async move {
        match inference::load_model(&model_owned, threads).await {
            Ok(()) => {}
            Err(UnevenError::LlmError(ref msg)) if msg.contains("not found") => {
                tracing::warn!("Model '{}' not found — using stub inference", model_owned);
            }
            Err(e) => return Err(e),
        }

        let infer_cfg = inference::InferConfig {
            max_tokens: None,
            temperature,
            top_p: None,
            repeat_penalty,
            max_context: None,
            grammar: grammar_owned,
            strip_thinking: model_owned.to_lowercase().contains("deepseek"),
        };

        inference::generate(
            &prompt_owned,
            system_owned.as_deref(),
            history_owned.as_deref(),
            &infer_cfg,
        )
        .await
    })
    .await
    .map_err(|e| UnevenError::LlmError(format!("Inference task panicked: {e}")))??;

    if params.model.to_lowercase().contains("deepseek") {
        content = inference::chat_template::strip_thinking_tokens(&content);
    }

    let system_len = params.system.as_ref().map_or(0, |s| s.len());
    let prompt_tokens = ((prompt.len() + system_len) as f64 / 4.0).ceil() as usize;

    let project_root = crate::infrastructure::config::loader::find_project_root(None);
    let _ = pricing::register_call(&project_root, &params.model, prompt_tokens, tokens_used);

    Ok(LlmResponse {
        content,
        prompt_tokens,
        completion_tokens: tokens_used,
        tokens_used: prompt_tokens + tokens_used,
        model: params.model.clone(),
        remaining_requests: None,
        remaining_tokens: None,
        limit_requests: None,
        limit_tokens: None,
        reset_requests: None,
        reset_tokens: None,
    })
}

/// Run inference with custom parameters and per-token streaming callback.
///
/// Identical to `infer_with_params` except `on_token` is called for each
/// incremental piece of text as it is produced. Returns a complete
/// `LlmResponse` with the full text and actual tokens generated.
pub async fn infer_with_params_streaming(
    prompt: &str,
    params: &InferParams,
    on_token: impl Fn(String) + Send + Sync + 'static,
) -> Result<LlmResponse, UnevenError> {
    let provider_str = params
        .provider
        .clone()
        .unwrap_or_else(|| "local".to_string());
    let provider = providers::Provider::from_string(&provider_str)?;

    if provider != providers::Provider::Local {
        let resp = providers::route_inference_streaming(
            provider,
            &params.model,
            prompt,
            params.system.as_deref(),
            params.history.as_deref(),
            params.max_tokens,
            params.temperature,
            on_token,
        )
        .await?;
        let system_len = params.system.as_ref().map_or(0, |s| s.len());
        let prompt_tokens = resp
            .prompt_tokens
            .unwrap_or_else(|| ((prompt.len() + system_len) as f64 / 4.0).ceil() as usize);
        let completion_tokens = resp
            .completion_tokens
            .unwrap_or_else(|| (resp.content.len() as f64 / 4.0).ceil() as usize);

        let project_root = crate::infrastructure::config::loader::find_project_root(None);
        let _ = pricing::register_call(
            &project_root,
            &params.model,
            prompt_tokens,
            completion_tokens,
        );

        return Ok(LlmResponse {
            content: resp.content,
            prompt_tokens,
            completion_tokens,
            tokens_used: prompt_tokens + completion_tokens,
            model: params.model.clone(),
            remaining_requests: resp.remaining_requests,
            remaining_tokens: resp.remaining_tokens,
            limit_requests: resp.limit_requests,
            limit_tokens: resp.limit_tokens,
            reset_requests: resp.reset_requests,
            reset_tokens: resp.reset_tokens,
        });
    }

    tracing::info!(
        "Running streaming LLM inference: model={}, max_tokens={}, temperature={}",
        params.model,
        params.max_tokens,
        params.temperature
    );

    let prompt_owned = prompt.to_string();
    let model_owned = params.model.clone();
    let threads = resolve_local_threads(params.threads);
    let temperature = params.temperature;
    let repeat_penalty = params.repeat_penalty;
    let grammar_owned = params.grammar.clone();
    let system_owned = params.system.clone();
    let history_owned = params.history.clone();

    let (mut content, tokens_used) = tokio::spawn(async move {
        match inference::load_model(&model_owned, threads).await {
            Ok(()) => {}
            Err(UnevenError::LlmError(ref msg)) if msg.contains("not found") => {
                tracing::warn!(
                    "Model '{}' not found — streaming inference unavailable",
                    model_owned
                );
            }
            Err(e) => return Err(e),
        }

        let infer_cfg = inference::InferConfig {
            max_tokens: None,
            temperature,
            top_p: None,
            repeat_penalty,
            max_context: None,
            grammar: grammar_owned,
            strip_thinking: model_owned.to_lowercase().contains("deepseek"),
        };

        inference::generate_streaming(
            &prompt_owned,
            system_owned.as_deref(),
            history_owned.as_deref(),
            &infer_cfg,
            on_token,
        )
        .await
    })
    .await
    .map_err(|e| UnevenError::LlmError(format!("Streaming inference task panicked: {e}")))??;

    if params.model.to_lowercase().contains("deepseek") {
        content = inference::chat_template::strip_thinking_tokens(&content);
    }

    let system_len = params.system.as_ref().map_or(0, |s| s.len());
    let prompt_tokens = ((prompt.len() + system_len) as f64 / 4.0).ceil() as usize;

    let project_root = crate::infrastructure::config::loader::find_project_root(None);
    let _ = pricing::register_call(&project_root, &params.model, prompt_tokens, tokens_used);

    Ok(LlmResponse {
        content,
        prompt_tokens,
        completion_tokens: tokens_used,
        tokens_used: prompt_tokens + tokens_used,
        model: params.model.clone(),
        remaining_requests: None,
        remaining_tokens: None,
        limit_requests: None,
        limit_tokens: None,
        reset_requests: None,
        reset_tokens: None,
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
