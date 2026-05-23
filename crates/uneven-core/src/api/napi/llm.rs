use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;
use crate::infrastructure::llm;
use super::error_utils::to_napi_error;

async fn active_model() -> String {
    if let Some(engine) = super::ENGINE.get() {
        engine.get_config().await.brain.model
    } else {
        "llama-3.2-1b-q4".to_string()
    }
}

#[napi]
pub async fn unload_local_model() -> Result<()> {
    tracing::info!("napi: unloading local model");
    llm::unload_local_model().await;
    Ok(())
}

#[napi]
pub async fn llm_embed(text: String) -> Result<Vec<f64>> {
    let embedding = llm::embed(&text).await
        .map_err(|e| to_napi_error(e, "[UE-05000006]"))?;
    Ok(embedding.into_iter().map(|x| x as f64).collect())
}

#[napi]
pub async fn llm_batch_embed(texts: Vec<String>) -> Result<Vec<Vec<f64>>> {
    let refs: Vec<&str> = texts.iter().map(|s| s.as_str()).collect();
    let embeddings = llm::batch_embed(refs).await
        .map_err(|e| to_napi_error(e, "[UE-05000007]"))?;
    Ok(embeddings.into_iter().map(|v| v.into_iter().map(|x| x as f64).collect()).collect())
}

#[napi]
pub async fn llm_infer(
    prompt: String,
    max_tokens: u32,
    threads: u32,
    temperature: f64,
    repeat_penalty: f64,
    grammar: Option<String>,
) -> Result<String> {
    llm::reset_local_interrupt();
    let params = llm::InferParams {
        model:          active_model().await,
        threads,
        max_tokens:     max_tokens as usize,
        temperature,
        repeat_penalty: repeat_penalty as f32,
        max_context:    4096,
        grammar,
        provider:       Some("local".to_string()),
        system:         None,
        history:        None,
    };
    let response = llm::infer_with_params(&prompt, &params).await
        .map_err(|e| to_napi_error(e, "[UE-05000008]"))?;
    serde_json::to_string(&response)
        .map_err(|e| to_napi_error(e, "[UE-03000002]"))
}

#[napi]
pub async fn llm_infer_stream(
    prompt: String,
    max_tokens: u32,
    threads: u32,
    temperature: f64,
    repeat_penalty: f64,
    grammar: Option<String>,
    on_token: ThreadsafeFunction<String>,
) -> Result<String> {
    llm::reset_local_interrupt();
    let params = llm::InferParams {
        model:          active_model().await,
        threads,
        max_tokens:     max_tokens as usize,
        temperature,
        repeat_penalty: repeat_penalty as f32,
        max_context:    4096,
        grammar,
        provider:       Some("local".to_string()),
        system:         None,
        history:        None,
    };
    let response = llm::infer_with_params_streaming(&prompt, &params, move |token: String| {
        on_token.call(Ok(token), ThreadsafeFunctionCallMode::NonBlocking);
    }).await
    .map_err(|e| to_napi_error(e, "[UE-05000009]"))?;
    serde_json::to_string(&response)
        .map_err(|e| to_napi_error(e, "[UE-03000002]"))
}

#[napi]
pub fn interrupt_local_inference() {
    llm::interrupt_local_inference();
}

#[napi]
pub fn reset_local_interrupt() {
    llm::reset_local_interrupt();
}

#[napi]
pub fn get_device_info() -> String {
    crate::infrastructure::llm::inference::active_device_name()
}
