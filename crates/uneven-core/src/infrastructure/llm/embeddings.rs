//! Embedding generation — Candle BERT (all-MiniLM-L6-v2, 384-dim)
//!
//! When model files exist in ./models/embeddings/, uses a real BERT model
//! for semantic embeddings. Falls back to deterministic hash-based vectors
//! when files are not present, so the system degrades gracefully.
//!
//! Model files expected:
//!   ./models/embeddings/model.safetensors
//!   ./models/embeddings/tokenizer.json
//!   ./models/embeddings/config.json

use crate::UnevenError;
use once_cell::sync::Lazy;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::RwLock;

/// Embedding dimension produced by all-MiniLM-L6-v2
pub const EMBEDDING_DIM: usize = 384;

const MODEL_PATH:      &str = "./models/embeddings/model.safetensors";
const TOKENIZER_PATH:  &str = "./models/embeddings/tokenizer.json";
const CONFIG_PATH:     &str = "./models/embeddings/config.json";

// ─── Candle state (only compiled when feature "llm" is active) ───────────────

#[cfg(feature = "llm")]
mod candle_state {
    use candle_core::{DType, Device, Tensor};
    use candle_nn::VarBuilder;
    use candle_transformers::models::bert::{BertModel, Config};
    use tokenizers::Tokenizer;

    pub struct BertState {
        pub model: BertModel,
        pub tokenizer: Tokenizer,
        pub device: Device,
    }

    pub fn try_load() -> anyhow::Result<BertState> {
        let device = Device::Cpu;

        // Tokenizer
        let tokenizer = Tokenizer::from_file(super::TOKENIZER_PATH)
            .map_err(|e| anyhow::anyhow!("Tokenizer load failed: {e}"))?;

        // Config
        let config_str = std::fs::read_to_string(super::CONFIG_PATH)
            .map_err(|e| anyhow::anyhow!("Config read failed: {e}"))?;
        let config: Config = serde_json::from_str(&config_str)
            .map_err(|e| anyhow::anyhow!("Config parse failed: {e}"))?;

        // Weights
        let vb = unsafe {
            VarBuilder::from_mmaped_safetensors(
                &[super::MODEL_PATH],
                DType::F32,
                &device,
            )?
        };

        let model = BertModel::load(vb, &config)?;

        Ok(BertState { model, tokenizer, device })
    }

    pub fn embed_text(text: &str, state: &BertState) -> anyhow::Result<Vec<f32>> {
        let encoding = state.tokenizer
            .encode(text, true)
            .map_err(|e| anyhow::anyhow!("Tokenize: {e}"))?;

        let ids:      Vec<u32> = encoding.get_ids().to_vec();
        let type_ids: Vec<u32> = vec![0u32; ids.len()];
        let mask:     Vec<u32> = encoding.get_attention_mask().to_vec();

        let dev = &state.device;

        let input    = Tensor::new(&ids[..],      dev)?.unsqueeze(0)?;
        let type_t   = Tensor::new(&type_ids[..], dev)?.unsqueeze(0)?;
        let mask_t   = Tensor::new(&mask[..],     dev)?.unsqueeze(0)?;

        // [1, seq_len, hidden_size]
        let hidden = state.model.forward(&input, &type_t, Some(&mask_t))?;

        // Mean pool over sequence → [1, hidden_size]
        let hidden   = hidden.squeeze(0)?;                   // [seq_len, 384]
        let seq_len  = hidden.dim(0)? as f64;
        let pooled   = (hidden.sum(0)? / seq_len)?;          // [384]

        let mut vec = pooled.to_dtype(DType::F32)?.to_vec1::<f32>()?;
        super::normalize_l2(&mut vec)?;
        Ok(vec)
    }
}

// Global BERT state — lazily initialized, None until model files are found.
// RwLock instead of Mutex: embed_text only requires &BertState (read-only),
// so multiple rayon threads can call embed_sync concurrently without serializing
// on a single write lock. This restores the parallelism that batch_embed promises.
#[cfg(feature = "llm")]
static BERT: Lazy<std::sync::RwLock<Option<candle_state::BertState>>> =
    Lazy::new(|| std::sync::RwLock::new(None));

/// Whether init was already attempted (avoids repeated disk checks).
/// AtomicBool is consistent with INTERRUPT / initialized patterns in this codebase.
/// compare_exchange guarantees only one caller proceeds even under concurrent init.
static MODEL_INIT_DONE: Lazy<AtomicBool> =
    Lazy::new(|| AtomicBool::new(false));

// ─── Public API ──────────────────────────────────────────────────────────────

/// Initialize embedding model if files are available.
/// Called once from `llm::init()`. Safe to call multiple times.
pub async fn init_embeddings() -> Result<(), UnevenError> {
    // compare_exchange: atomically set false→true.
    // Returns Err if already true — another caller already initialized (or is initializing).
    if MODEL_INIT_DONE
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(());
    }

    #[cfg(feature = "llm")]
    {
        let all_exist = std::path::Path::new(MODEL_PATH).exists()
            && std::path::Path::new(TOKENIZER_PATH).exists()
            && std::path::Path::new(CONFIG_PATH).exists();

        if all_exist {
            tracing::info!("Embeddings: loading Candle BERT from {}", MODEL_PATH);
            match candle_state::try_load() {
                Ok(state) => {
                    // unwrap_or_else recovers from a poisoned lock (a prior panic during
                    // write) by using the data anyway — preferable to crashing.
                    let mut guard = BERT.write().unwrap_or_else(|e| e.into_inner());
                    *guard = Some(state);
                    tracing::info!("Embeddings: BERT model loaded ({EMBEDDING_DIM}-dim)");
                }
                Err(e) => {
                    tracing::warn!("Embeddings: BERT load failed — using fallback ({e})");
                }
            }
        } else {
            tracing::warn!(
                "Embeddings: model files not found — using hash fallback. \
                 Run `uneven init` to download the embedding model."
            );
        }
    }

    #[cfg(not(feature = "llm"))]
    tracing::warn!("Embeddings: llm feature disabled — using hash fallback");

    Ok(())
}

/// Generate a {EMBEDDING_DIM}-dimensional embedding for `text`.
///
/// Uses real Candle BERT when model is loaded; falls back to deterministic
/// hash-based vectors so the system always returns a usable result.
pub async fn generate_embedding(text: &str) -> Result<Vec<f32>, UnevenError> {
    if text.is_empty() {
        return Err(UnevenError::LlmError("Cannot embed empty text".to_string()));
    }

    #[cfg(feature = "llm")]
    {
        // embed_text is CPU-bound (BERT forward pass). block_in_place signals
        // tokio to yield this thread to other tasks while we compute, without
        // spawning an extra thread. The std::sync::Mutex guard is acquired and
        // released entirely within the synchronous block, so there is no risk
        // of holding it across an await point.
        let result = tokio::task::block_in_place(|| {
            let guard = BERT.read().unwrap_or_else(|e| e.into_inner());
            guard.as_ref().map(|state| candle_state::embed_text(text, state))
        });

        if let Some(embed_result) = result {
            return embed_result
                .map_err(|e| UnevenError::LlmError(format!("BERT embed failed: {e}")));
        }
    }

    // Fallback: high-quality deterministic hash embedding
    Ok(hash_embed(text))
}

/// Batch embedding — processes texts in parallel using rayon.
///
/// When the real BERT model is loaded the work is CPU-bound; rayon distributes
/// it across the thread pool initialized in init_engine. When using the hash
/// fallback the operation is cheap enough that parallelism still helps at scale.
pub async fn batch_embed(texts: Vec<&str>) -> Result<Vec<Vec<f32>>, UnevenError> {
    use rayon::prelude::*;

    tracing::info!("Batch embedding {} texts", texts.len());

    // Perform all embeddings in parallel on the rayon thread pool.
    // block_in_place yields the tokio thread while rayon runs.
    //
    // IMPORTANT: we call embed_sync() directly here — never block_on() inside
    // a rayon thread, because rayon threads are not tokio worker threads and
    // block_in_place (used inside generate_embedding) would panic on them.
    let results: Vec<Result<Vec<f32>, UnevenError>> =
        tokio::task::block_in_place(|| {
            texts.par_iter().map(|t| embed_sync(t)).collect()
        });

    results.into_iter().collect()
}

/// Synchronous embedding — called from rayon threads inside batch_embed.
///
/// Mirrors generate_embedding but stays fully synchronous so it is safe to
/// call from any thread (tokio worker or rayon). Never use block_on here.
fn embed_sync(text: &str) -> Result<Vec<f32>, UnevenError> {
    if text.is_empty() {
        return Err(UnevenError::LlmError("Cannot embed empty text".to_string()));
    }

    #[cfg(feature = "llm")]
    {
        // RwLock::read() allows multiple rayon threads to enter concurrently,
        // which is safe because embed_text only needs &BertState (immutable).
        let guard = BERT.read().unwrap_or_else(|e| e.into_inner());
        if let Some(state) = guard.as_ref() {
            return candle_state::embed_text(text, state)
                .map_err(|e| UnevenError::LlmError(format!("BERT embed failed: {e}")));
        }
    }

    Ok(hash_embed(text))
}

/// Returns true when the real Candle BERT model is loaded and active
pub fn is_real_model_loaded() -> bool {
    #[cfg(feature = "llm")]
    {
        BERT.read().map(|g| g.is_some()).unwrap_or(false)
    }
    #[cfg(not(feature = "llm"))]
    false
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/// Improved hash-based embedding — produces EMBEDDING_DIM-dimensional vectors
/// that are meaningfully different for different texts (not just text length).
/// Uses FNV-1a inspired mixing for better distribution.
fn hash_embed(text: &str) -> Vec<f32> {
    let mut embedding = vec![0.0f32; EMBEDDING_DIM];
    let bytes = text.as_bytes();

    // Trigram-based feature extraction
    for window in bytes.windows(3) {
        let h = fnv3(window[0], window[1], window[2]);
        let idx = (h as usize) % EMBEDDING_DIM;
        embedding[idx] += 1.0;
    }

    // Word-level features
    for word in text.split_whitespace() {
        let h = word.bytes().fold(2166136261u32, |acc, b| {
            (acc ^ b as u32).wrapping_mul(16777619)
        });
        let idx = (h as usize) % EMBEDDING_DIM;
        embedding[idx] += 2.0; // weight words higher than trigrams
    }

    // Character-level features for short texts
    for (i, &b) in bytes.iter().enumerate() {
        let pos_hash = (b as u32).wrapping_mul(2654435769).wrapping_add(i as u32);
        let idx = (pos_hash as usize) % EMBEDDING_DIM;
        embedding[idx] += 0.5;
    }

    if let Err(e) = normalize_l2(&mut embedding) {
        tracing::warn!("hash_embed: L2 normalization failed ({e}) — returning unnormalized vector");
    }
    embedding
}

#[inline]
fn fnv3(a: u8, b: u8, c: u8) -> u32 {
    let h = 2166136261u32;
    let h = h.wrapping_mul(16777619) ^ a as u32;
    let h = h.wrapping_mul(16777619) ^ b as u32;
    h.wrapping_mul(16777619) ^ c as u32
}

/// L2-normalize a mutable vector in place
pub fn normalize_l2(vec: &mut [f32]) -> Result<(), UnevenError> {
    let norm: f32 = vec.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm == 0.0 {
        return Err(UnevenError::LlmError("Cannot normalize zero vector".to_string()));
    }
    for x in vec.iter_mut() {
        *x /= norm;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── Pure function tests (no model, always run) ─────────────────────────

    #[test]
    fn normalize_l2_unit_vector_is_unchanged() {
        let mut v = vec![1.0_f32, 0.0, 0.0];
        normalize_l2(&mut v).unwrap();
        assert!((v[0] - 1.0).abs() < 1e-6);
        assert!(v[1].abs() < 1e-6);
    }

    #[test]
    fn normalize_l2_scales_to_unit_norm() {
        let mut v = vec![3.0_f32, 4.0]; // norm = 5.0
        normalize_l2(&mut v).unwrap();
        let norm: f32 = v.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-6, "norm={norm}");
        assert!((v[0] - 0.6).abs() < 1e-6);
        assert!((v[1] - 0.8).abs() < 1e-6);
    }

    #[test]
    fn normalize_l2_zero_vector_returns_err() {
        let mut v = vec![0.0_f32, 0.0, 0.0];
        assert!(normalize_l2(&mut v).is_err());
    }

    #[test]
    fn hash_embed_output_dimension() {
        let emb = hash_embed("hello world");
        assert_eq!(emb.len(), EMBEDDING_DIM);
    }

    #[test]
    fn hash_embed_is_normalized() {
        let emb = hash_embed("test input");
        let norm: f32 = emb.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-5, "norm={norm}");
    }

    #[test]
    fn hash_embed_is_deterministic() {
        let a = hash_embed("same text");
        let b = hash_embed("same text");
        assert_eq!(a, b);
    }

    #[test]
    fn hash_embed_differs_for_different_inputs() {
        let a = hash_embed("async rust tokio");
        let b = hash_embed("SELECT * FROM users");
        let dot: f32 = a.iter().zip(&b).map(|(x, y)| x * y).sum();
        assert!(dot < 0.99, "embeddings too similar: dot={dot}");
    }

    #[test]
    fn fnv3_is_deterministic() {
        assert_eq!(fnv3(1, 2, 3), fnv3(1, 2, 3));
    }

    #[test]
    fn fnv3_different_inputs_differ() {
        assert_ne!(fnv3(1, 2, 3), fnv3(3, 2, 1));
        assert_ne!(fnv3(0, 0, 0), fnv3(0, 0, 1));
    }

    // ── Candle model tests (require model file on disk — skipped in CI) ────

    #[ignore = "requires Candle model file on disk"]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_embedding_dimension() {
        let emb = generate_embedding("hello world").await.unwrap();
        assert_eq!(emb.len(), EMBEDDING_DIM);
    }

    #[ignore = "requires Candle model file on disk"]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_embedding_normalized() {
        let emb = generate_embedding("test sentence").await.unwrap();
        let norm: f32 = emb.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 0.001, "norm={norm}");
    }

    #[ignore = "requires Candle model file on disk"]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_different_texts_differ() {
        let a = generate_embedding("async rust tokio runtime").await.unwrap();
        let b = generate_embedding("SELECT * FROM users WHERE id = 1").await.unwrap();
        let dot: f32 = a.iter().zip(&b).map(|(x, y)| x * y).sum();
        assert!(dot < 0.99, "embeddings too similar: dot={dot}");
    }

    #[ignore = "requires Candle model file on disk"]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_empty_text_errors() {
        let result = generate_embedding("").await;
        assert!(result.is_err());
    }
}
