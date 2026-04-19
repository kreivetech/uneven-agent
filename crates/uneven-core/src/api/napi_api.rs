use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;
use std::sync::{Arc, OnceLock};
use crate::application::UnevenEngine;
use crate::domain::UnevenConfig;
use crate::infrastructure::{llm, retrieval, knowledge};

const UNEVEN_VERSION: &str = env!("CARGO_PKG_VERSION");

static ENGINE: OnceLock<Arc<UnevenEngine>> = OnceLock::new();

#[allow(dead_code)]
fn get_engine() -> Result<Arc<UnevenEngine>> {
    ENGINE
        .get()
        .cloned()
        .ok_or_else(|| Error::new(Status::GenericFailure, "engine not initialized; call init_engine first"))
}

/// NAPI-exposed retrieval result — returned directly as a JS object,
/// eliminating the JSON string serialization + parse round-trip.
#[napi(object)]
pub struct NapiRetrievalResult {
    pub documents: Vec<String>,
    pub scores: Vec<f64>,
}

/// Native binding: Initialize Uneven engine
#[napi]
pub async fn init_engine(config_json: String, threads: u32) -> Result<String> {
    tracing::info!("napi: initializing Uneven engine (threads={})", threads);

    // Initialize global Rayon pool once. This affects all parallel iterators (Candle on CPU).
    if let Err(e) = rayon::ThreadPoolBuilder::new()
        .num_threads(threads as usize)
        .build_global()
    {
        tracing::warn!("napi: rayon thread pool init failed ({}); using rayon defaults", e);
    }

    if ENGINE.get().is_some() {
        return Err(Error::new(Status::GenericFailure, "engine already initialized"));
    }

    let config: UnevenConfig = serde_json::from_str(&config_json)
        .map_err(|e| Error::new(Status::InvalidArg, format!("init_engine: invalid config JSON: {}", e)))?;

    let engine = Arc::new(UnevenEngine::new(config));
    engine
        .initialize()
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("engine init failed: {}", e)))?;

    ENGINE
        .set(engine)
        .map_err(|_| Error::new(Status::GenericFailure, "engine already initialized (concurrent call)"))?;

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

/// Native binding: Generate embedding for text.
///
/// Returns the 384-dim vector directly as Vec<f64> — NAPI-RS maps this to a JS
/// number[] with zero JSON round-trip, eliminating string allocation and parsing
/// that was present in the previous String-based API.
#[napi]
pub async fn llm_embed(text: String) -> Result<Vec<f64>> {
    tracing::debug!("napi: generating embedding for text (len={})", text.len());

    let embedding = llm::embed(&text)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Embedding failed: {}", e)))?;

    Ok(embedding.into_iter().map(|x| x as f64).collect())
}

/// Native binding: Generate embeddings for a batch of texts in parallel.
///
/// Internally uses rayon::par_iter so all texts are embedded concurrently on
/// the CPU thread pool. Wall time ≈ single embed time regardless of batch size
/// (up to the number of rayon threads). Returns a Vec of Vec<f64> — one per
/// input text, in the same order — with no JSON serialization overhead.
#[napi]
pub async fn llm_batch_embed(texts: Vec<String>) -> Result<Vec<Vec<f64>>> {
    tracing::debug!("napi: batch embedding {} texts", texts.len());

    if texts.is_empty() {
        return Ok(vec![]);
    }

    // batch_embed takes Vec<&str>; build refs from the owned strings
    let refs: Vec<&str> = texts.iter().map(|s| s.as_str()).collect();

    let embeddings = llm::batch_embed(refs)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Batch embedding failed: {}", e)))?;

    Ok(embeddings
        .into_iter()
        .map(|v| v.into_iter().map(|x| x as f64).collect())
        .collect())
}

/// Native binding: Run LLM inference
///
/// * `temperature`    — 0.0 = greedy argmax (default); 0.7 = mild sampling
/// * `repeat_penalty` — 1.0 = disabled; 1.1 = mild penalty (default)
#[napi]
pub async fn llm_infer(
    prompt: String,
    max_tokens: u32,
    threads: u32,
    temperature: f64,
    repeat_penalty: f64,
) -> Result<String> {
    tracing::info!(
        "napi: running inference (prompt_len={}, max_tokens={}, temperature={}, repeat_penalty={})",
        prompt.len(), max_tokens, temperature, repeat_penalty
    );

    // Reset interrupt flag so previous interrupts don't block new generation
    llm::reset_local_interrupt();

    let params = llm::InferParams {
        model:          "llama-3.2-1b".to_string(),
        threads,
        max_tokens:     max_tokens as usize,
        temperature,
        repeat_penalty: repeat_penalty as f32,
        max_context:    2048,
    };
    let response = llm::infer_with_params(&prompt, &params)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Inference failed: {}", e)))?;

    let json_response = serde_json::to_string(&response)
        .map_err(|e| Error::new(Status::GenericFailure, format!("JSON serialization failed: {}", e)))?;

    Ok(json_response)
}

/// Native binding: Semantic search in vector store.
///
/// Returns a NapiRetrievalResult object directly — no JSON serialization.
/// NAPI-RS maps the struct fields to JS object properties with zero
/// string allocation, matching the same zero-copy pattern used by llm_embed.
#[napi]
pub async fn retrieval_search(embedding: Vec<f64>, top_k: u32) -> Result<NapiRetrievalResult> {
    tracing::info!("napi: semantic search (embedding_dim={}, top_k={})", embedding.len(), top_k);

    let embedding_f32: Vec<f32> = embedding.into_iter().map(|x| x as f32).collect();

    let results = retrieval::semantic_search(embedding_f32, top_k as usize)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Search failed: {}", e)))?;

    Ok(NapiRetrievalResult {
        documents: results.documents,
        scores: results.scores.into_iter().map(|x| x as f64).collect(),
    })
}

/// Native binding: Store a single document with embedding in vector store.
/// Prefer store_documents_batch when indexing multiple chunks — it acquires
/// the write lock only once instead of once per chunk.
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

/// Native binding: Store multiple documents in a single write-lock acquisition.
///
/// All five slices must have the same length. This replaces N sequential
/// store_document() calls with a single NAPI round-trip and a single
/// RwLock::write() — critical for performance during batch indexing where
/// a single file may produce dozens of chunks.
#[napi]
pub async fn store_documents_batch(
    doc_ids:      Vec<String>,
    doc_paths:    Vec<String>,
    doc_contents: Vec<String>,
    doc_types:    Vec<String>,
    embeddings:   Vec<Vec<f64>>,
) -> Result<()> {
    let n = doc_ids.len();
    if n == 0 { return Ok(()); }

    if doc_paths.len() != n || doc_contents.len() != n || doc_types.len() != n || embeddings.len() != n {
        return Err(Error::new(
            Status::InvalidArg,
            format!(
                "store_documents_batch: all slices must have equal length \
                 (ids={}, paths={}, contents={}, types={}, embeddings={})",
                n, doc_paths.len(), doc_contents.len(), doc_types.len(), embeddings.len(),
            ),
        ));
    }

    tracing::debug!("napi: batch storing {} documents", n);

    let docs: Vec<(retrieval::StoredDocument, Vec<f32>)> = doc_ids
        .into_iter()
        .zip(doc_paths)
        .zip(doc_contents)
        .zip(doc_types)
        .zip(embeddings)
        .map(|((((id, path), content), doc_type), emb)| {
            let doc = retrieval::StoredDocument { id, path, content, doc_type };
            let emb_f32: Vec<f32> = emb.into_iter().map(|x| x as f32).collect();
            (doc, emb_f32)
        })
        .collect();

    retrieval::add_documents(docs)
        .await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Batch store failed: {}", e)))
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
    if std::path::Path::new(&path)
        .components()
        .any(|c| c == std::path::Component::ParentDir)
    {
        return Err(Error::new(Status::InvalidArg, "load_file_content: path traversal not allowed"));
    }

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

/// Native binding: Run LLM inference with per-token streaming callback.
///
/// Calls `on_token` for each incremental piece of text as it is generated.
/// Uses `ThreadsafeFunction` so the callback fires on the Node.js event loop
/// while the Candle generation loop runs in `block_in_place` on a tokio thread,
/// allowing the JS caller to receive tokens progressively.
///
/// Returns the same JSON payload as `llm_infer` once generation completes.
#[napi]
pub async fn llm_infer_stream(
    prompt: String,
    max_tokens: u32,
    threads: u32,
    temperature: f64,
    repeat_penalty: f64,
    on_token: ThreadsafeFunction<String>,
) -> Result<String> {
    tracing::info!(
        "napi: streaming inference (prompt_len={}, max_tokens={}, temperature={}, repeat_penalty={})",
        prompt.len(), max_tokens, temperature, repeat_penalty
    );

    llm::reset_local_interrupt();

    let params = llm::InferParams {
        model:          "llama-3.2-1b".to_string(),
        threads,
        max_tokens:     max_tokens as usize,
        temperature,
        repeat_penalty: repeat_penalty as f32,
        max_context:    2048,
    };
    let response = llm::infer_with_params_streaming(
        &prompt,
        &params,
        move |token: String| {
            on_token.call(Ok(token), ThreadsafeFunctionCallMode::NonBlocking);
        },
    )
    .await
    .map_err(|e| Error::new(Status::GenericFailure, format!("Streaming inference failed: {}", e)))?;

    let json_response = serde_json::to_string(&response)
        .map_err(|e| Error::new(Status::GenericFailure, format!("JSON serialization failed: {}", e)))?;

    Ok(json_response)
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

/// Native binding: Return the active inference device name.
/// Returns "CPU", "CUDA:0", "Metal:0", or "none" when no model is loaded.
#[napi]
pub fn get_device_info() -> String {
    crate::infrastructure::llm::inference::active_device_name()
}
