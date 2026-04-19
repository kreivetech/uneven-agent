//! Vector store and semantic retrieval module
//!
//! Two search backends, selected at compile time:
//!
//!   default (no feature flags)
//!     HashMap + brute-force cosine similarity + bincode persistence.
//!     Fast for < 10 k documents; zero extra build dependencies.
//!
//!   --features vector-store
//!     usearch HNSW approximate nearest-neighbour index.
//!     O(log n) search instead of O(n); ideal for large knowledge bases.
//!     Requires cmake and a C++ compiler at build time.
//!
//! Persistence layout
//!   .uneven/vectors.bin        — bincode store (default backend)
//!   .uneven/vectors.usearch    — HNSW graph   (vector-store backend)
//!   .uneven/vectors.meta.bin   — doc metadata  (vector-store backend)
//!
//! Migration: if the legacy vectors.json produced by versions < 0.14.0 is
//! found, it is read once, migrated to the active format, and removed.

use crate::UnevenError;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;
use once_cell::sync::Lazy;
use std::collections::HashMap;

// ─── Shared types ─────────────────────────────────────────────────────────────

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
    pub doc_type: String,
}

// ─── Storage paths ────────────────────────────────────────────────────────────

const STORE_DIR:  &str = "./.uneven";
const STORE_BIN:  &str = "./.uneven/vectors.bin";
const STORE_JSON: &str = "./.uneven/vectors.json";  // legacy — migration only
#[cfg(feature = "vector-store")]
const STORE_USEARCH:     &str = "./.uneven/vectors.usearch";
#[cfg(feature = "vector-store")]
const STORE_USEARCH_TMP: &str = "./.uneven/vectors.usearch.tmp";
#[cfg(feature = "vector-store")]
const STORE_META_BIN: &str = "./.uneven/vectors.meta.bin";

// ═══════════════════════════════════════════════════════════════════════════════
//  DEFAULT BACKEND — HashMap + brute-force cosine + bincode persistence
// ═══════════════════════════════════════════════════════════════════════════════

#[cfg(not(feature = "vector-store"))]
mod hashmap_backend {
    use super::*;
    use std::collections::BinaryHeap;

    /// In-memory state.  Derived with Serialize/Deserialize so it can be
    /// persisted directly — no intermediate PersistedStore clone needed.
    #[derive(Default, Serialize, Deserialize)]
    pub struct VectorStoreState {
        pub embeddings: HashMap<String, Vec<f32>>,
        pub documents:  HashMap<String, StoredDocument>,
    }

    pub static STORE: Lazy<RwLock<VectorStoreState>> =
        Lazy::new(|| RwLock::new(VectorStoreState::default()));

    pub async fn init() -> Result<(), UnevenError> {
        tracing::info!("Vector store (HashMap backend): initializing");

        std::fs::create_dir_all(STORE_DIR)
            .map_err(|e| UnevenError::RetrievalError(format!("create_dir_all failed: {e}")))?;

        let mut store = STORE.write().await;

        // Try binary format first
        if std::path::Path::new(STORE_BIN).exists() {
            match tokio::fs::read(STORE_BIN).await {
                Ok(bytes) => match bincode::deserialize::<VectorStoreState>(&bytes) {
                    Ok(loaded) => {
                        let n = loaded.documents.len();
                        *store = loaded;
                        tracing::info!("Vector store loaded from binary ({n} documents)");
                        return Ok(());
                    }
                    Err(e) => tracing::warn!("Binary store corrupt — trying JSON migration: {e}"),
                },
                Err(e) => tracing::warn!("Failed to read binary store: {e}"),
            }
        }

        // Migrate legacy JSON
        if std::path::Path::new(STORE_JSON).exists() {
            tracing::info!("Migrating vector store from JSON to binary");
            if let Ok(json) = tokio::fs::read_to_string(STORE_JSON).await {
                #[derive(Deserialize)]
                struct Legacy {
                    embeddings: HashMap<String, Vec<f32>>,
                    documents:  HashMap<String, StoredDocument>,
                }
                if let Ok(legacy) = serde_json::from_str::<Legacy>(&json) {
                    let n = legacy.documents.len();
                    store.embeddings = legacy.embeddings;
                    store.documents  = legacy.documents;
                    tracing::info!("Migrated {n} documents from JSON");
                    if write_binary(&store).await.is_ok() {
                        let _ = tokio::fs::remove_file(STORE_JSON).await;
                        tracing::info!("Migration complete — legacy JSON removed");
                    }
                    return Ok(());
                }
            }
        }

        tracing::info!("Vector store initialized empty");
        Ok(())
    }

    pub async fn add(docs: Vec<(StoredDocument, Vec<f32>)>) -> Result<(), UnevenError> {
        if docs.is_empty() { return Ok(()); }
        tracing::debug!("Adding {} documents", docs.len());
        let mut store = STORE.write().await;
        for (doc, emb) in docs {
            if emb.is_empty() { continue; }
            store.embeddings.insert(doc.id.clone(), emb);
            store.documents.insert(doc.id.clone(), doc);
        }
        Ok(())
    }

    pub async fn flush() -> Result<(), UnevenError> {
        let store = STORE.read().await;
        write_binary(&store).await
    }

    pub async fn search(query: Vec<f32>, top_k: usize) -> Result<RetrievalResult, UnevenError> {
        if query.is_empty() {
            return Err(UnevenError::RetrievalError("Empty query embedding".into()));
        }
        let store = STORE.read().await;
        if store.embeddings.is_empty() {
            return Ok(RetrievalResult { documents: vec![], scores: vec![] });
        }

        // O(n log k) min-heap — avoids full sort of all n results
        #[derive(Eq, PartialEq)]
        struct Entry(u32, String);
        impl Ord for Entry {
            fn cmp(&self, o: &Self) -> std::cmp::Ordering { self.0.cmp(&o.0) }
        }
        impl PartialOrd for Entry {
            fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> { Some(self.cmp(o)) }
        }

        let mut heap: BinaryHeap<std::cmp::Reverse<Entry>> =
            BinaryHeap::with_capacity(top_k + 1);

        for (id, emb) in &store.embeddings {
            let score = cosine_sim(&query, emb).max(0.0);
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

        let mut top: Vec<Entry> = heap.into_iter().map(|r| r.0).collect();
        top.sort_unstable_by_key(|b| std::cmp::Reverse(b.0));

        let mut documents = Vec::with_capacity(top.len());
        let mut scores    = Vec::with_capacity(top.len());
        for Entry(bits, id) in top {
            if let Some(doc) = store.documents.get(&id) {
                documents.push(doc.content.clone());
                scores.push(f32::from_bits(bits));
            }
        }
        Ok(RetrievalResult { documents, scores })
    }

    pub async fn clear() -> Result<(), UnevenError> {
        let mut store = STORE.write().await;
        store.embeddings.clear();
        store.documents.clear();
        for p in [STORE_BIN, STORE_JSON] {
            let _ = tokio::fs::remove_file(p).await;
        }
        Ok(())
    }

    pub async fn stats() -> (usize, usize) {
        let s = STORE.read().await;
        (s.documents.len(), s.embeddings.len())
    }

    async fn write_binary(store: &VectorStoreState) -> Result<(), UnevenError> {
        let bytes = bincode::serialize(store)
            .map_err(|e| UnevenError::RetrievalError(format!("Bincode serialize: {e}")))?;
        let tmp = format!("{STORE_BIN}.tmp");
        tokio::fs::write(&tmp, &bytes).await
            .map_err(|e| UnevenError::RetrievalError(format!("Write tmp: {e}")))?;
        tokio::fs::rename(&tmp, STORE_BIN).await
            .map_err(|e| UnevenError::RetrievalError(format!("Rename: {e}")))?;
        tracing::debug!("Vector store flushed ({} docs, {} bytes)",
            store.documents.len(), bytes.len());
        Ok(())
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  HNSW BACKEND — usearch approximate nearest-neighbour + bincode metadata
// ═══════════════════════════════════════════════════════════════════════════════

#[cfg(feature = "vector-store")]
mod hnsw_backend {
    use super::*;
    use std::sync::Mutex as StdMutex;
    use usearch::{Index, IndexOptions, MetricKind, ScalarKind};

    /// Document metadata and key mappings — serialised with bincode.
    #[derive(Default, Serialize, Deserialize)]
    pub struct StoreMeta {
        /// usearch u64 key → document ID
        pub key_to_id: HashMap<u64, String>,
        /// document ID → usearch u64 key
        pub id_to_key: HashMap<String, u64>,
        /// document content + path + type
        pub documents: HashMap<String, StoredDocument>,
        /// next available usearch key
        pub next_key: u64,
    }

    /// Combined store: HNSW index + metadata.
    /// Index wrapped in StdMutex because usearch add/search are not &mut safe
    /// for concurrent use without external locking.
    pub struct HnswStore {
        pub index: StdMutex<Index>,
        pub meta:  StoreMeta,
    }

    /// EMBEDDING_DIM must match the model (all-MiniLM-L6-v2 = 384)
    const DIMS: usize = 384;

    fn make_index() -> Result<Index, UnevenError> {
        let mut opts = IndexOptions::default();
        opts.dimensions    = DIMS;
        opts.metric        = MetricKind::Cos;
        opts.quantization  = ScalarKind::F32;
        opts.connectivity  = 16;   // HNSW M — trade-off: memory vs recall
        opts.expansion_add = 128;  // ef_construction — higher = better recall, slower build
        Index::new(&opts)
            .map_err(|e| UnevenError::RetrievalError(format!("usearch Index::new: {e}")))
    }

    pub static STORE: Lazy<RwLock<HnswStore>> = Lazy::new(|| {
        let index = make_index().expect("usearch index construction must not fail at startup");
        RwLock::new(HnswStore {
            index: StdMutex::new(index),
            meta:  StoreMeta::default(),
        })
    });

    pub async fn init() -> Result<(), UnevenError> {
        tracing::info!("Vector store (HNSW backend): initializing");

        std::fs::create_dir_all(STORE_DIR)
            .map_err(|e| UnevenError::RetrievalError(format!("create_dir_all: {e}")))?;

        let mut store = STORE.write().await;

        // ── Load HNSW index + metadata ────────────────────────────────────────
        let usearch_exists = std::path::Path::new(STORE_USEARCH).exists();
        let meta_exists    = std::path::Path::new(STORE_META_BIN).exists();

        if usearch_exists && meta_exists {
            match try_load_hnsw(&mut store).await {
                Ok(n) => {
                    tracing::info!("HNSW store loaded ({n} documents)");
                    return Ok(());
                }
                Err(e) => tracing::warn!("HNSW load failed — rebuilding from JSON if available: {e}"),
            }
        }

        // ── Migrate from legacy JSON ──────────────────────────────────────────
        if std::path::Path::new(STORE_JSON).exists() {
            tracing::info!("Migrating vector store from JSON to HNSW");
            if let Ok(json) = tokio::fs::read_to_string(STORE_JSON).await {
                #[derive(Deserialize)]
                struct Legacy {
                    embeddings: HashMap<String, Vec<f32>>,
                    documents:  HashMap<String, StoredDocument>,
                }
                if let Ok(legacy) = serde_json::from_str::<Legacy>(&json) {
                    let n = legacy.documents.len();
                    // Rebuild index from the legacy embeddings
                    {
                        let mut idx = store.index.lock().unwrap_or_else(|e| e.into_inner());
                        *idx = make_index()?;
                        idx.reserve(n.max(1024))
                            .map_err(|e| UnevenError::RetrievalError(format!("reserve: {e}")))?;
                        for (id, emb) in &legacy.embeddings {
                            let key = store.meta.next_key;
                            store.meta.next_key += 1;
                            store.meta.key_to_id.insert(key, id.clone());
                            store.meta.id_to_key.insert(id.clone(), key);
                            if let Err(e) = idx.add(key, emb) {
                                tracing::warn!("HNSW add failed for {id}: {e}");
                            }
                        }
                    }
                    store.meta.documents = legacy.documents;
                    tracing::info!("Migrated {n} documents from JSON");
                    if write_hnsw(&store).await.is_ok() {
                        let _ = tokio::fs::remove_file(STORE_JSON).await;
                        tracing::info!("Migration complete — legacy JSON removed");
                    }
                    return Ok(());
                }
            }
        }

        // ── Migrate from bincode (HashMap backend) ────────────────────────────
        if std::path::Path::new(STORE_BIN).exists() {
            tracing::info!("Migrating vector store from bincode to HNSW");
            if let Ok(bytes) = tokio::fs::read(STORE_BIN).await {
                #[derive(Deserialize)]
                struct BincodeStore {
                    embeddings: HashMap<String, Vec<f32>>,
                    documents:  HashMap<String, StoredDocument>,
                }
                if let Ok(old) = bincode::deserialize::<BincodeStore>(&bytes) {
                    let n = old.embeddings.len();
                    {
                        let mut idx = store.index.lock().unwrap_or_else(|e| e.into_inner());
                        *idx = make_index()?;
                        idx.reserve(n.max(1024))
                            .map_err(|e| UnevenError::RetrievalError(format!("reserve: {e}")))?;
                        for (id, emb) in &old.embeddings {
                            let key = store.meta.next_key;
                            store.meta.next_key += 1;
                            store.meta.key_to_id.insert(key, id.clone());
                            store.meta.id_to_key.insert(id.clone(), key);
                            if let Err(e) = idx.add(key, emb) {
                                tracing::warn!("HNSW add failed for {id}: {e}");
                            }
                        }
                    }
                    store.meta.documents = old.documents;
                    tracing::info!("Migrated {n} documents from bincode");
                    if write_hnsw(&store).await.is_ok() {
                        let _ = tokio::fs::remove_file(STORE_BIN).await;
                        tracing::info!("Migration complete — bincode removed");
                    }
                    return Ok(());
                }
            }
        }

        tracing::info!("HNSW store initialized empty");
        Ok(())
    }

    pub async fn add(docs: Vec<(StoredDocument, Vec<f32>)>) -> Result<(), UnevenError> {
        if docs.is_empty() { return Ok(()); }
        tracing::debug!("HNSW: adding {} documents", docs.len());

        let mut store = STORE.write().await;
        {
            let mut idx = store.index.lock().unwrap_or_else(|e| e.into_inner());
            // Reserve capacity in one shot
            let needed = store.meta.next_key as usize + docs.len();
            idx.reserve(needed)
                .map_err(|e| UnevenError::RetrievalError(format!("reserve: {e}")))?;

            for (doc, emb) in &docs {
                if emb.is_empty() { continue; }

                // If the document already exists, update in place
                let key = if let Some(&k) = store.meta.id_to_key.get(&doc.id) {
                    // usearch supports updating an existing key by re-adding
                    k
                } else {
                    let k = store.meta.next_key;
                    store.meta.next_key += 1;
                    store.meta.key_to_id.insert(k, doc.id.clone());
                    store.meta.id_to_key.insert(doc.id.clone(), k);
                    k
                };

                if let Err(e) = idx.add(key, emb) {
                    tracing::warn!("HNSW add failed for {}: {e}", doc.id);
                }
            }
        }
        for (doc, _) in docs {
            store.meta.documents.insert(doc.id.clone(), doc);
        }
        Ok(())
    }

    pub async fn flush() -> Result<(), UnevenError> {
        let store = STORE.read().await;
        write_hnsw(&store).await
    }

    pub async fn search(query: Vec<f32>, top_k: usize) -> Result<RetrievalResult, UnevenError> {
        if query.is_empty() {
            return Err(UnevenError::RetrievalError("Empty query embedding".into()));
        }
        let store = STORE.read().await;
        if store.meta.documents.is_empty() {
            return Ok(RetrievalResult { documents: vec![], scores: vec![] });
        }

        let results = {
            let idx = store.index.lock().unwrap_or_else(|e| e.into_inner());
            idx.search(&query, top_k)
                .map_err(|e| UnevenError::RetrievalError(format!("HNSW search: {e}")))?
        };

        let mut documents = Vec::with_capacity(results.keys.len());
        let mut scores    = Vec::with_capacity(results.keys.len());

        for (key, dist) in results.keys.iter().zip(results.distances.iter()) {
            if let Some(id) = store.meta.key_to_id.get(key) {
                if let Some(doc) = store.meta.documents.get(id) {
                    // usearch returns L2/cosine distance; convert to similarity
                    // For cosine metric: similarity = 1 - distance
                    let similarity = (1.0 - dist).max(0.0_f32);
                    documents.push(doc.content.clone());
                    scores.push(similarity);
                }
            }
        }

        Ok(RetrievalResult { documents, scores })
    }

    pub async fn clear() -> Result<(), UnevenError> {
        let mut store = STORE.write().await;
        store.meta = StoreMeta::default();
        {
            let mut idx = store.index.lock().unwrap_or_else(|e| e.into_inner());
            *idx = make_index()?;
        }
        for p in [STORE_USEARCH, STORE_USEARCH_TMP, STORE_META_BIN, STORE_JSON, STORE_BIN] {
            let _ = tokio::fs::remove_file(p).await;
        }
        Ok(())
    }

    pub async fn stats() -> (usize, usize) {
        let s = STORE.read().await;
        let n = s.meta.documents.len();
        let indexed = s.index.lock().unwrap_or_else(|e| e.into_inner()).size();
        (n, indexed)
    }

    async fn try_load_hnsw(store: &mut HnswStore) -> Result<usize, UnevenError> {
        // Load metadata
        let meta_bytes = tokio::fs::read(STORE_META_BIN).await
            .map_err(|e| UnevenError::RetrievalError(format!("read meta: {e}")))?;
        let meta = bincode::deserialize::<StoreMeta>(&meta_bytes)
            .map_err(|e| UnevenError::RetrievalError(format!("deserialize meta: {e}")))?;
        let n = meta.documents.len();

        // Load HNSW index from disk
        let new_index = Index::load(STORE_USEARCH)
            .map_err(|e| UnevenError::RetrievalError(format!("usearch load: {e}")))?;

        store.meta = meta;
        *store.index.lock().unwrap_or_else(|e| e.into_inner()) = new_index;
        Ok(n)
    }

    async fn write_hnsw(store: &HnswStore) -> Result<(), UnevenError> {
        // Save HNSW graph atomically (tmp + rename)
        store.index.lock().unwrap_or_else(|e| e.into_inner())
            .save(STORE_USEARCH_TMP)
            .map_err(|e| UnevenError::RetrievalError(format!("usearch save tmp: {e}")))?;
        tokio::fs::rename(STORE_USEARCH_TMP, STORE_USEARCH).await
            .map_err(|e| UnevenError::RetrievalError(format!("rename usearch: {e}")))?;

        // Save metadata
        let meta_bytes = bincode::serialize(&store.meta)
            .map_err(|e| UnevenError::RetrievalError(format!("bincode serialize meta: {e}")))?;
        let tmp = format!("{STORE_META_BIN}.tmp");
        tokio::fs::write(&tmp, &meta_bytes).await
            .map_err(|e| UnevenError::RetrievalError(format!("write meta tmp: {e}")))?;
        tokio::fs::rename(&tmp, STORE_META_BIN).await
            .map_err(|e| UnevenError::RetrievalError(format!("rename meta: {e}")))?;

        tracing::debug!(
            "HNSW store flushed ({} docs)", store.meta.documents.len()
        );
        Ok(())
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  Public API — dispatches to the active backend
// ═══════════════════════════════════════════════════════════════════════════════

pub async fn init_store() -> Result<(), UnevenError> {
    #[cfg(feature = "vector-store")]
    { hnsw_backend::init().await }
    #[cfg(not(feature = "vector-store"))]
    { hashmap_backend::init().await }
}

pub async fn add_documents(
    docs: Vec<(StoredDocument, Vec<f32>)>,
) -> Result<(), UnevenError> {
    #[cfg(feature = "vector-store")]
    { hnsw_backend::add(docs).await }
    #[cfg(not(feature = "vector-store"))]
    { hashmap_backend::add(docs).await }
}

pub async fn flush_store() -> Result<(), UnevenError> {
    #[cfg(feature = "vector-store")]
    { hnsw_backend::flush().await }
    #[cfg(not(feature = "vector-store"))]
    { hashmap_backend::flush().await }
}

pub async fn semantic_search(
    query_embedding: Vec<f32>,
    top_k: usize,
) -> Result<RetrievalResult, UnevenError> {
    #[cfg(feature = "vector-store")]
    { hnsw_backend::search(query_embedding, top_k).await }
    #[cfg(not(feature = "vector-store"))]
    { hashmap_backend::search(query_embedding, top_k).await }
}

pub async fn clear_index() -> Result<(), UnevenError> {
    #[cfg(feature = "vector-store")]
    { hnsw_backend::clear().await }
    #[cfg(not(feature = "vector-store"))]
    { hashmap_backend::clear().await }
}

pub async fn get_stats() -> Result<(usize, usize), UnevenError> {
    #[cfg(feature = "vector-store")]
    { Ok(hnsw_backend::stats().await) }
    #[cfg(not(feature = "vector-store"))]
    { Ok(hashmap_backend::stats().await) }
}

pub fn assemble_context(results: &RetrievalResult) -> String {
    let mut ctx = String::from("## RELEVANT CONTEXT\n\n");
    if results.documents.is_empty() {
        ctx.push_str("(No relevant documents found)\n");
    } else {
        for (doc, score) in results.documents.iter().zip(&results.scores) {
            ctx.push_str(&format!("**Relevance: {:.2}%**\n\n", score * 100.0));
            ctx.push_str(doc);
            ctx.push_str("\n\n---\n\n");
        }
    }
    ctx
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

/// Dot product of two L2-normalised vectors = cosine similarity.
#[inline]
fn cosine_sim(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() { return 0.0; }
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── cosine_sim ─────────────────────────────────────────────────────────

    #[test]
    fn cosine_identical_unit_vectors_is_one() {
        let v = vec![1.0_f32, 0.0, 0.0];
        let s = cosine_sim(&v, &v);
        assert!((s - 1.0).abs() < 1e-6, "expected 1.0, got {s}");
    }

    #[test]
    fn cosine_orthogonal_vectors_is_zero() {
        let a = vec![1.0_f32, 0.0, 0.0];
        let b = vec![0.0_f32, 1.0, 0.0];
        let s = cosine_sim(&a, &b);
        assert!(s.abs() < 1e-6, "expected 0.0, got {s}");
    }

    #[test]
    fn cosine_opposite_vectors_is_negative_one() {
        let a = vec![1.0_f32, 0.0];
        let b = vec![-1.0_f32, 0.0];
        let s = cosine_sim(&a, &b);
        assert!((s + 1.0).abs() < 1e-6, "expected -1.0, got {s}");
    }

    #[test]
    fn cosine_mismatched_lengths_is_zero() {
        let a = vec![1.0_f32, 0.0, 0.0];
        let b = vec![1.0_f32, 0.0];
        assert_eq!(cosine_sim(&a, &b), 0.0);
    }

    #[test]
    fn cosine_empty_vectors_is_zero() {
        assert_eq!(cosine_sim(&[], &[]), 0.0);
    }

    #[test]
    fn cosine_partial_overlap() {
        // 45° angle → cos = 0.707
        let a = vec![1.0_f32, 0.0];
        let b = vec![0.5_f32.sqrt(), 0.5_f32.sqrt()];
        let s = cosine_sim(&a, &b);
        assert!((s - 0.5_f32.sqrt()).abs() < 1e-5, "expected ~0.707, got {s}");
    }

    // ── assemble_context ───────────────────────────────────────────────────

    #[test]
    fn assemble_empty_results() {
        let r = RetrievalResult { documents: vec![], scores: vec![] };
        let ctx = assemble_context(&r);
        assert!(ctx.contains("No relevant documents found"));
    }

    #[test]
    fn assemble_single_document_contains_score_and_content() {
        let r = RetrievalResult {
            documents: vec!["fn main() {}".to_string()],
            scores:    vec![0.85],
        };
        let ctx = assemble_context(&r);
        assert!(ctx.contains("85.00%"),      "score not found: {ctx}");
        assert!(ctx.contains("fn main() {}"), "content not found: {ctx}");
        assert!(ctx.contains("---"),          "separator not found: {ctx}");
    }

    #[test]
    fn assemble_score_one_formats_as_100() {
        let r = RetrievalResult {
            documents: vec!["doc".to_string()],
            scores:    vec![1.0],
        };
        let ctx = assemble_context(&r);
        assert!(ctx.contains("100.00%"), "{ctx}");
    }

    #[test]
    fn assemble_multiple_documents_all_present() {
        let r = RetrievalResult {
            documents: vec!["alpha".to_string(), "beta".to_string()],
            scores:    vec![0.9, 0.5],
        };
        let ctx = assemble_context(&r);
        assert!(ctx.contains("alpha"));
        assert!(ctx.contains("beta"));
        assert!(ctx.contains("90.00%"));
        assert!(ctx.contains("50.00%"));
    }

    #[test]
    fn assemble_starts_with_header() {
        let r = RetrievalResult { documents: vec![], scores: vec![] };
        assert!(assemble_context(&r).starts_with("## RELEVANT CONTEXT"));
    }
}
