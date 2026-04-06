//! Vector store and semantic retrieval module
//!
//! Performs semantic search on indexed documents using usearch.
//! Returns relevant context for LLM prompts.
//! Uses 1024-dimensional embeddings persisted to disk.

use crate::error::TimoroError;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use once_cell::sync::Lazy;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RetrievalResult {
    pub documents: Vec<String>,
    pub scores: Vec<f32>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct StoredDocument {
    pub id: String,
    pub path: String,
    pub content: String,
    pub doc_type: String, // "file", "database", "url"
}

/// Vector store state (in-memory for now, would persist with usearch)
static VECTOR_STORE: Lazy<Arc<RwLock<VectorStoreState>>> = Lazy::new(|| {
    Arc::new(RwLock::new(VectorStoreState {
        embeddings: HashMap::new(),
        documents: HashMap::new(),
        index_count: 0,
    }))
});

struct VectorStoreState {
    embeddings: HashMap<String, Vec<f32>>,
    documents: HashMap<String, StoredDocument>,
    index_count: usize,
}

const STORE_PATH: &str = "./.timoro/vectors.json";

#[derive(Debug, Serialize, Deserialize)]
struct PersistedStore {
    embeddings: HashMap<String, Vec<f32>>,
    documents: HashMap<String, StoredDocument>,
}

/// Initialize vector store — loads from disk if available
pub async fn init_store() -> Result<(), TimoroError> {
    tracing::info!("Initializing vector store at {}", STORE_PATH);

    // Create timoro cache directory if not exists
    let cache_dir = "./.timoro";
    std::fs::create_dir_all(cache_dir)
        .map_err(|e| TimoroError::RetrievalError(format!("Failed to create cache dir: {}", e)))?;

    // Load existing index from disk
    let mut store = VECTOR_STORE.write().await;
    if std::path::Path::new(STORE_PATH).exists() {
        match std::fs::read_to_string(STORE_PATH) {
            Ok(json) => {
                match serde_json::from_str::<PersistedStore>(&json) {
                    Ok(persisted) => {
                        let count = persisted.documents.len();
                        store.embeddings = persisted.embeddings;
                        store.documents = persisted.documents;
                        store.index_count = count;
                        tracing::info!("Loaded {} documents from disk", count);
                    }
                    Err(e) => tracing::warn!("Failed to parse vector store: {} — starting fresh", e),
                }
            }
            Err(e) => tracing::warn!("Failed to read vector store: {} — starting fresh", e),
        }
    }

    tracing::info!("Vector store initialized with {} documents", store.index_count);
    Ok(())
}

/// Persist vector store to disk
async fn persist_store(store: &VectorStoreState) -> Result<(), TimoroError> {
    let persisted = PersistedStore {
        embeddings: store.embeddings.clone(),
        documents: store.documents.clone(),
    };

    let json = serde_json::to_string(&persisted)
        .map_err(|e| TimoroError::RetrievalError(format!("Serialize failed: {}", e)))?;

    std::fs::write(STORE_PATH, json)
        .map_err(|e| TimoroError::RetrievalError(format!("Write failed: {}", e)))?;

    tracing::debug!("Vector store persisted to {}", STORE_PATH);
    Ok(())
}

/// Add documents with embeddings to vector store
pub async fn add_documents(
    docs: Vec<(StoredDocument, Vec<f32>)>,
) -> Result<(), TimoroError> {
    tracing::info!("Adding {} documents to vector store", docs.len());

    if docs.is_empty() {
        return Ok(());
    }

    let mut store = VECTOR_STORE.write().await;

    for (doc, embedding) in docs {
        if embedding.len() != 1024 {
            tracing::warn!(
                "Document {} has embedding of size {} (expected 1024)",
                doc.id,
                embedding.len()
            );
        }

        store.embeddings.insert(doc.id.clone(), embedding);
        store.documents.insert(doc.id.clone(), doc);
        store.index_count += 1;
    }

    tracing::info!("Vector store now contains {} documents", store.index_count);

    Ok(())
}

/// Flush vector store to disk explicitly (call after batch indexing)
pub async fn flush_store() -> Result<(), TimoroError> {
    let store = VECTOR_STORE.read().await;
    persist_store(&store).await
}

/// Semantic search in vector store
///
/// Returns top_k most similar documents by cosine similarity
pub async fn semantic_search(
    query_embedding: Vec<f32>,
    top_k: usize,
) -> Result<RetrievalResult, TimoroError> {
    tracing::info!("Semantic search with top_k={}", top_k);

    if query_embedding.len() != 1024 {
        return Err(TimoroError::RetrievalError(
            format!("Query embedding has wrong dimension: {} (expected 1024)", query_embedding.len())
        ));
    }

    let store = VECTOR_STORE.read().await;

    if store.embeddings.is_empty() {
        tracing::debug!("Vector store is empty, returning no results");
        return Ok(RetrievalResult {
            documents: vec![],
            scores: vec![],
        });
    }

    // Calculate cosine similarity with all stored embeddings
    let mut results: Vec<(String, f32)> = store
        .embeddings
        .iter()
        .map(|(id, embedding)| {
            let similarity = cosine_similarity(&query_embedding, embedding);
            (id.clone(), similarity)
        })
        .collect();

    // Sort by similarity (descending)
    results.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    // Take top-k
    let mut documents = Vec::new();
    let mut scores = Vec::new();

    for (id, score) in results.iter().take(top_k) {
        if let Some(doc) = store.documents.get(id) {
            documents.push(doc.content.clone());
            scores.push(*score);
        }
    }

    tracing::debug!("Found {} relevant documents", documents.len());

    Ok(RetrievalResult { documents, scores })
}

/// Clear all documents from vector store
pub async fn clear_index() -> Result<(), TimoroError> {
    tracing::info!("Clearing vector store index");

    let mut store = VECTOR_STORE.write().await;

    store.embeddings.clear();
    store.documents.clear();
    store.index_count = 0;

    // Remove persisted file
    if std::path::Path::new(STORE_PATH).exists() {
        let _ = std::fs::remove_file(STORE_PATH);
    }

    tracing::info!("Vector store cleared");

    Ok(())
}

/// Get vector store statistics
pub async fn get_stats() -> Result<(usize, usize), TimoroError> {
    let store = VECTOR_STORE.read().await;

    Ok((store.documents.len(), store.index_count))
}

/// Assemble context for LLM from retrieval results
pub fn assemble_context(results: &RetrievalResult) -> String {
    let mut context = String::new();
    context.push_str("## RELEVANT CONTEXT\n\n");

    if results.documents.is_empty() {
        context.push_str("(No relevant documents found)\n");
    } else {
        for (doc, score) in results.documents.iter().zip(&results.scores) {
            context.push_str(&format!("**Relevance: {:.2}%**\n\n", score * 100.0));
            context.push_str(doc);
            context.push_str("\n\n---\n\n");
        }
    }

    context
}

/// Cosine similarity between two vectors
fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() {
        return 0.0;
    }

    let mut dot_product = 0.0f32;

    for i in 0..a.len() {
        dot_product += a[i] * b[i];
    }

    // Both vectors should be L2-normalized, so cosine similarity = dot product
    dot_product
}
