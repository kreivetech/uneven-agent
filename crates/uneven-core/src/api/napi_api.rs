use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::infrastructure::{llm, retrieval, knowledge};
const UNEVEN_VERSION: &str = "0.12.6";

/// Native binding: Initialize Uneven engine
#[napi]
pub async fn init_engine(_config_json: String, threads: u32) -> Result<String> {
    tracing::info!("napi: initializing Uneven engine (threads={})", threads);
    
    // Initialize global Rayon pool once. This affects all parallel iterators (Candle on CPU).
    let _ = rayon::ThreadPoolBuilder::new()
        .num_threads(threads as usize)
        .build_global();

    Ok("Engine initialized successfully".to_string())
}

/// Native binding: Initialize LLM engine and vector store.
#[napi]
pub async fn init_llm_engine(provider: String, threads: u32) -> Result<String> {
    tracing::info!("Initializing LLM engine from napi (provider={}, threads={})", provider, threads);

    // Initialize LLM module — only loads local model when provider == "local"
    llm::init(&provider, threads).await
        .map_err(|e| Error::new(Status::GenericFailure, format!("LLM init failed: {}", e)))?;

    // Initialize vector store
    retrieval::init_store().await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Vector store init failed: {}", e)))?;

    Ok(format!("LLM engine initialized (provider={})", provider))
}

/// Native binding: Unload local model from memory.
#[napi]
pub async fn unload_local_model() -> Result<()> {
    tracing::info!("napi: unloading local model from memory");
    llm::unload_local_model().await;
    Ok(())
}

/// Native binding: Generate embedding for text
#[napi]
pub async fn llm_embed(text: String) -> Result<String> {
    tracing::debug!("napi: generating embedding for text (len={})", text.len());

    let embedding = llm::embed(&text)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Embedding failed: {}", e)))?;

    // Serialize embedding to JSON string
    let json_embedding = serde_json::to_string(&embedding)
        .map_err(|e| Error::new(Status::GenericFailure, format!("JSON serialization failed: {}", e)))?;

    Ok(json_embedding)
}

/// Native binding: Run LLM inference
#[napi]
pub async fn llm_infer(prompt: String, max_tokens: u32, threads: u32) -> Result<String> {
    tracing::info!("napi: running inference (prompt_len={}, max_tokens={}, threads={})", prompt.len(), max_tokens, threads);

    // Reset interrupt flag so previous interrupts don't block new generation
    llm::reset_local_interrupt();

    let prompt_cloned = prompt.clone();
    let response = tokio::task::spawn_blocking(move || {
        futures::executor::block_on(async {
            llm::infer_with_params(&prompt_cloned, max_tokens as usize, "llama-3.2-1b", threads).await
        })
    })
    .await
    .map_err(|e| Error::new(Status::GenericFailure, format!("Blocking task failed: {}", e)))?
    .map_err(|e| Error::new(Status::GenericFailure, format!("Inference failed: {}", e)))?;

    // Serialize response to JSON string
    let json_response = serde_json::to_string(&response)
        .map_err(|e| Error::new(Status::GenericFailure, format!("JSON serialization failed: {}", e)))?;

    Ok(json_response)
}

/// Native binding: Semantic search in vector store
#[napi]
pub async fn retrieval_search(embedding: Vec<f64>, top_k: u32) -> Result<String> {
    tracing::info!("napi: semantic search (embedding_dim={}, top_k={})", embedding.len(), top_k);

    // Convert f64 to f32
    let embedding_f32: Vec<f32> = embedding.into_iter().map(|x| x as f32).collect();

    let results = retrieval::semantic_search(embedding_f32, top_k as usize)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Search failed: {}", e)))?;

    // Serialize results to JSON string for easier transport
    let json_result = serde_json::to_string(&results)
        .map_err(|e| Error::new(Status::GenericFailure, format!("JSON serialization failed: {}", e)))?;

    Ok(json_result)
}

/// Native binding: Store document with embedding in vector store
#[napi]
pub async fn store_document(
    doc_id: String,
    doc_path: String,
    doc_content: String,
    doc_type: String,
    embedding: Vec<f64>,
) -> Result<()> {
    tracing::debug!("napi: storing document id={}", doc_id);

    let embedding_f32: Vec<f32> = embedding.into_iter().map(|x| x as f32).collect();

    let doc = retrieval::StoredDocument {
        id: doc_id,
        path: doc_path,
        content: doc_content,
        doc_type,
    };

    retrieval::add_documents(vec![(doc, embedding_f32)])
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Store document failed: {}", e)))
}

/// Native binding: Flush vector store to disk (call after batch indexing)
#[napi]
pub async fn flush_vector_store() -> Result<()> {
    retrieval::flush_store()
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Flush failed: {}", e)))
}

/// Native binding: Load file content from disk
#[napi]
pub async fn load_file_content(path: String) -> Result<String> {
    tracing::info!("napi: loading file content from: {}", path);

    knowledge::file_loader::load_file_content(&path)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("File load failed: {}", e)))
}

/// Native binding: Interrupt current local inference
#[napi]
pub fn interrupt_local_inference() {
    llm::interrupt_local_inference();
}

/// Native binding: Reset interrupt status
#[napi]
pub fn reset_local_interrupt() {
    llm::reset_local_interrupt();
}

/// Native binding: External provider inference (stub — routing happens in TypeScript)
#[napi]
pub async fn external_infer(
    _prompt: String,
    provider: String,
    _model: String,
    _max_tokens: u32,
) -> Result<String> {
    tracing::info!("napi: external_infer provider={}", provider);

    // External inference is handled in TypeScript layer
    Err(Error::new(
        Status::GenericFailure,
        format!("external_infer: use TypeScript ExternalProviders for provider={}", provider),
    ))
}

/// Native binding: Get engine version
#[napi]
pub fn get_version() -> String {
    UNEVEN_VERSION.to_string()
}

#[napi(object)]
pub struct EngineInfo {
    pub version: String,
    pub platform: String,
}

/// Native binding: Get engine info
#[napi]
pub fn get_engine_info() -> EngineInfo {
    EngineInfo {
        version: UNEVEN_VERSION.to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}
