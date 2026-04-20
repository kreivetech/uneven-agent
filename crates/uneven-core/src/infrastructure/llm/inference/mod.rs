use crate::UnevenError;
use once_cell::sync::Lazy;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::RwLock;

pub mod types;
pub mod device;
pub mod loader;
pub mod engine;

pub use types::GenerateParams;
pub use loader::LlamaState;

#[cfg(feature = "llm")]
pub static LLAMA: Lazy<tokio::sync::Mutex<Option<LlamaState>>> =
    Lazy::new(|| tokio::sync::Mutex::new(None));

pub static LOADED_MODEL: Lazy<RwLock<Option<String>>> =
    Lazy::new(|| RwLock::new(None));

pub static INTERRUPT: Lazy<AtomicBool> =
    Lazy::new(|| AtomicBool::new(false));

pub static MODEL_LOADED: Lazy<AtomicBool> =
    Lazy::new(|| AtomicBool::new(false));

pub async fn load_model(model_name: &str, _threads: u32) -> Result<(), UnevenError> {
    {
        let current = LOADED_MODEL.read().await;
        if current.as_deref() == Some(model_name) {
            return Ok(());
        }
    }

    let model_path = format!("./models/{model_name}.gguf");
    if !std::path::Path::new(&model_path).exists() {
        return Err(UnevenError::LlmError(format!("Model not found: {model_path}")));
    }

    #[cfg(feature = "llm")]
    {
        match loader::try_load(model_name) {
            Ok(state) => {
                let device_name = state.device_name.clone();
                let mut guard = LLAMA.lock().await;
                *guard = Some(state);
                let mut current = LOADED_MODEL.write().await;
                *current = Some(model_name.to_string());
                MODEL_LOADED.store(true, Ordering::Release);
                tracing::info!("Inference: model '{model_name}' ready on {device_name}");
            }
            Err(e) => return Err(UnevenError::LlmError(format!("Failed to load model: {e}"))),
        }
    }
    #[cfg(not(feature = "llm"))]
    return Err(UnevenError::LlmError("LLM feature disabled".into()));

    Ok(())
}

pub async fn run_inference(
    prompt: &str,
    max_tokens: usize,
    temperature: f64,
    top_p: Option<f64>,
    repeat_penalty: f32,
    max_context: usize,
) -> Result<(String, usize), UnevenError> {
    INTERRUPT.store(false, Ordering::SeqCst);
    let params = GenerateParams { max_tokens, temperature, top_p, repeat_penalty, max_context };

    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        let Some(state) = guard.as_mut() else {
            return Err(UnevenError::ModelNotFound("Model not loaded".into()));
        };

        let result = tokio::task::block_in_place(|| engine::generate(state, prompt, &params));

        match result {
            Ok(r) => Ok(r),
            Err(e) if device::is_oom(&e) => {
                // Drop current state to free GPU memory for CPU fallback
                *guard = None;
                drop(guard);
                
                let model_name = LOADED_MODEL.read().await.clone().unwrap_or_default();
                tracing::warn!("Inference: OOM on GPU, falling back to CPU for '{model_name}'");
                
                let mut cpu_state = loader::try_load_on_device(&model_name, candle_core::Device::Cpu)
                    .map_err(|e| UnevenError::OutOfMemory(format!("CPU fallback load failed: {e}")))?;
                
                let retry = tokio::task::block_in_place(|| engine::generate(&mut cpu_state, prompt, &params));
                
                let mut guard = LLAMA.lock().await;
                *guard = Some(cpu_state);
                retry.map_err(|e| UnevenError::LlmError(format!("CPU fallback failed: {e}")))
            }
            Err(e) => Err(UnevenError::LlmError(format!("Generation failed: {e}"))),
        }
    }
    #[cfg(not(feature = "llm"))]
    Err(UnevenError::LlmError("LLM feature disabled".into()))
}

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
    let params = GenerateParams { max_tokens, temperature, top_p, repeat_penalty, max_context };

    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        let Some(state) = guard.as_mut() else {
            return Err(UnevenError::ModelNotFound("Model not loaded".into()));
        };

        let result = tokio::task::block_in_place(|| {
            engine::generate_streaming(state, prompt, &params, &on_token, &INTERRUPT)
        });

        match result {
            Ok(r) => Ok(r),
            Err(e) if device::is_oom(&e) => {
                *guard = None;
                drop(guard);
                
                let model_name = LOADED_MODEL.read().await.clone().unwrap_or_default();
                let mut cpu_state = loader::try_load_on_device(&model_name, candle_core::Device::Cpu)
                    .map_err(|e| UnevenError::OutOfMemory(format!("CPU fallback load failed: {e}")))?;
                
                let retry = tokio::task::block_in_place(|| {
                    engine::generate_streaming(&mut cpu_state, prompt, &params, &on_token, &INTERRUPT)
                });
                
                let mut guard = LLAMA.lock().await;
                *guard = Some(cpu_state);
                retry.map_err(|e| UnevenError::LlmError(format!("CPU fallback streaming failed: {e}")))
            }
            Err(_e) if INTERRUPT.load(Ordering::SeqCst) => Err(UnevenError::Interrupted),
            Err(e) => Err(UnevenError::LlmError(format!("Streaming failed: {e}"))),
        }
    }
    #[cfg(not(feature = "llm"))]
    Err(UnevenError::LlmError("LLM feature disabled".into()))
}

pub fn is_model_loaded() -> bool {
    MODEL_LOADED.load(Ordering::Acquire)
}

pub fn loaded_model_name() -> Option<String> {
    LOADED_MODEL.try_read().ok().and_then(|g| g.clone())
}

pub async fn unload_model() {
    #[cfg(feature = "llm")]
    {
        let mut guard = LLAMA.lock().await;
        *guard = None;
    }
    let mut current = LOADED_MODEL.write().await;
    *current = None;
    MODEL_LOADED.store(false, Ordering::Release);
}

pub fn interrupt() {
    INTERRUPT.store(true, Ordering::SeqCst);
}

pub fn reset_interrupt() {
    INTERRUPT.store(false, Ordering::SeqCst);
}

pub fn active_device_name() -> String {
    #[cfg(feature = "llm")]
    if let Ok(guard) = LLAMA.try_lock() {
        if let Some(state) = guard.as_ref() {
            return state.device_name.clone();
        }
    }
    if is_model_loaded() { "CPU".to_string() } else { "none".to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_llama_mutex_availability() {
        // Verify that the static mutex can be locked and updated
        let mut guard = LLAMA.lock().await;
        *guard = None; // Reset for test
        assert!(guard.is_none());
        drop(guard);

        // Verify it can be locked again immediately
        let guard2 = LLAMA.try_lock();
        assert!(guard2.is_ok());
    }

    #[tokio::test]
    async fn test_mutex_resilience_on_failure() {
        // Simulate a scenario where a "task" holds the lock 
        // This is a sanity check for tokio's RAII drop behavior in our engine context.
        {
            let _guard = LLAMA.lock().await;
            // Guard is held here
            assert!(LLAMA.try_lock().is_err()); 
        }
        
        // Guard should be dropped now
        assert!(LLAMA.try_lock().is_ok());
    }
}
