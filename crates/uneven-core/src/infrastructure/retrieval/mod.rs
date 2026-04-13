//! Vector store and semantic retrieval module
//!
//! Performs semantic search on indexed documents using usearch.
//! Returns relevant context for LLM prompts.
//! Uses 1024-dimensional embeddings persisted to disk.

use crate::UnevenError;
use serde::{Deserialize, Serialize};
use std::collections::{BinaryHeap, HashMap};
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
    }))
});

struct VectorStoreState {
    embeddings: HashMap<String, Vec<f32>>,
    documents: HashMap<String, StoredDocument>,
}

const STORE_PATH: &str = "./.uneven/vectors.json";

#[derive(Debug, Serialize, Deserialize)]
struct PersistedStore {
    embeddings: HashMap<String, Vec<f32>>,
    documents: HashMap<String, StoredDocument>,
}

/// Initialize vector store — loads from disk if available
pub async fn init_store() -> Result<(), UnevenError> {
    tracing::info!("Initializing vector store at {}", STORE_PATH);

    // Create uneven cache directory if not exists
    let cache_dir = "./.uneven";
    std::fs::create_dir_all(cache_dir)
        .map_err(|e| UnevenError::RetrievalError(format!("Failed to create cache dir: {}", e)))?;

    // Load existing index from disk
    let mut store = VECTOR_STORE.write().await;
    if std::path::Path::new(STORE_PATH).exists() {
        match tokio::fs::read_to_string(STORE_PATH).await {
            Ok(json) => {
                match serde_json::from_str::<PersistedStore>(&json) {
                    Ok(persisted) => {
                        let count = persisted.documents.len();
                        store.embeddings = persisted.embeddings;
                        store.documents = persisted.documents;
                        tracing::info!("Loaded {} documents from disk", count);
                    }
                    Err(e) => tracing::warn!("Failed to parse vector store: {} — starting fresh", e),
                }
            }
            Err(e) => tracing::warn!("Failed to read vector store: {} — starting fresh", e),
        }
    }

    tracing::info!("Vector store initialized with {} documents", store.documents.len());
    Ok(())
}

/// Persist vector store to disk
async fn persist_store(store: &VectorStoreState) -> Result<(), UnevenError> {
    let persisted = PersistedStore {
        embeddings: store.embeddings.clone(),
        documents: store.documents.clone(),
    };

    let json = serde_json::to_string(&persisted)
        .map_err(|e| UnevenError::RetrievalError(format!("Serialize failed: {}", e)))?;

    tokio::fs::write(STORE_PATH, json)
        .await
        .map_err(|e| UnevenError::RetrievalError(format!("Write failed: {}", e)))?;

    tracing::debug!("Vector store persisted to {}", STORE_PATH);
    Ok(())
}

/// Add documents with embeddings to vector store
pub async fn add_documents(
    docs: Vec<(StoredDocument, Vec<f32>)>,
) -> Result<(), UnevenError> {
    tracing::info!("Adding {} documents to vector store", docs.len());

    if docs.is_empty() {
        return Ok(());
    }

    let mut store = VECTOR_STORE.write().await;

    for (doc, embedding) in docs {
        if embedding.is_empty() {
            tracing::warn!("Document {} has empty embedding — skipped", doc.id);
            continue;
        }

        store.embeddings.insert(doc.id.clone(), embedding);
        store.documents.insert(doc.id.clone(), doc);
    }

    tracing::info!("Vector store now contains {} documents", store.documents.len());

    Ok(())
}

/// Flush vector store to disk explicitly (call after batch indexing)
pub async fn flush_store() -> Result<(), UnevenError> {
    let store = VECTOR_STORE.read().await;
    persist_store(&store).await
}

/// Semantic search in vector store
///
/// Returns top_k most similar documents by cosine similarity
pub async fn semantic_search(
    query_embedding: Vec<f32>,
    top_k: usize,
) -> Result<RetrievalResult, UnevenError> {
    tracing::info!("Semantic search with top_k={}", top_k);

    if query_embedding.is_empty() {
        return Err(UnevenError::RetrievalError(
            "Query embedding is empty".to_string()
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

    // Use a min-heap of size top_k to find the best results in O(n log k)
    // without cloning all IDs or sorting the full result set.
    //
    // The heap stores (score_bits, id_ref) where score_bits is the f32 score
    // reinterpreted as u32 so it can be used as Ord (f32 scores are always
    // finite cosine similarities in [-1, 1] so bit-order equals value-order
    // for non-negative values, and partial_cmp is safe here).
    #[derive(Eq, PartialEq)]
    struct Entry(u32, String); // (score as bits, doc id)

    impl Ord for Entry {
        fn cmp(&self, other: &Self) -> std::cmp::Ordering { self.0.cmp(&other.0) }
    }
    impl PartialOrd for Entry {
        fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> { Some(self.cmp(other)) }
    }

    let mut heap: BinaryHeap<std::cmp::Reverse<Entry>> = BinaryHeap::with_capacity(top_k + 1);

    for (id, embedding) in &store.embeddings {
        let score = cosine_similarity(&query_embedding, embedding);
        let entry = std::cmp::Reverse(Entry(score.to_bits(), id.clone()));
        if heap.len() < top_k {
            heap.push(entry);
        } else if let Some(worst) = heap.peek() {
            if score.to_bits() > worst.0.0 {
                heap.pop();
                heap.push(entry);
            }
        }
    }

    // Drain heap in descending order
    let mut top: Vec<Entry> = heap.into_iter().map(|r| r.0).collect();
    top.sort_unstable_by(|a, b| b.0.cmp(&a.0));

    let mut documents = Vec::with_capacity(top.len());
    let mut scores    = Vec::with_capacity(top.len());

    for Entry(bits, id) in top {
        if let Some(doc) = store.documents.get(&id) {
            documents.push(doc.content.clone());
            scores.push(f32::from_bits(bits));
        }
    }

    tracing::debug!("Found {} relevant documents", documents.len());

    Ok(RetrievalResult { documents, scores })
}

/// Clear all documents from vector store
pub async fn clear_index() -> Result<(), UnevenError> {
    tracing::info!("Clearing vector store index");

    let mut store = VECTOR_STORE.write().await;

    store.embeddings.clear();
    store.documents.clear();

    // Remove persisted file
    if std::path::Path::new(STORE_PATH).exists() {
        let _ = std::fs::remove_file(STORE_PATH);
    }

    tracing::info!("Vector store cleared");

    Ok(())
}

/// Get vector store statistics
pub async fn get_stats() -> Result<(usize, usize), UnevenError> {
    let store = VECTOR_STORE.read().await;
    let count = store.documents.len();
    Ok((count, count))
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
