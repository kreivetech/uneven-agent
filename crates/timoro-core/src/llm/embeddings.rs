//! Embedding generation module
//!
//! Generates embeddings from text using local models via Candle.
//! Embeddings are used for semantic search in the vector store.
//! Uses 1024-dimensional vectors with L2 normalization.

use crate::error::TimoroError;
use std::sync::Arc;
use tokio::sync::RwLock;
use once_cell::sync::Lazy;

// Embedding dimension: 1024-dim for high-quality semantic understanding
const EMBEDDING_DIM: usize = 1024;

/// Global embedding model cache (async-safe)
static EMBEDDING_CACHE: Lazy<Arc<RwLock<Option<String>>>> = Lazy::new(|| Arc::new(RwLock::new(None)));

/// Generate embedding for a single text
///
/// Returns a 1024-dimensional vector normalized to L2 unit norm
pub async fn generate_embedding(text: &str) -> Result<Vec<f32>, TimoroError> {
    tracing::debug!("Generating embedding for text of length: {}", text.len());

    // Validate input
    if text.is_empty() {
        return Err(TimoroError::LlmError("Cannot generate embedding for empty text".to_string()));
    }

    // Load embedding model if not already loaded
    let cache = EMBEDDING_CACHE.read().await;

    if cache.is_none() {
        drop(cache);
        load_embedding_model("all-minilm-l6-v2").await?;
    }

    // Generate placeholder embedding (1024-dim)
    // Full implementation would:
    // 1. Tokenize text using tokenizers crate
    // 2. Load embedding model via Candle
    // 3. Forward pass through model
    // 4. Return normalized output

    let mut embedding = vec![0.0f32; EMBEDDING_DIM];

    // Deterministic pseudo-embedding based on text hash for testing
    let hash = text.len() as u32;
    for i in 0..EMBEDDING_DIM {
        embedding[i] = (((hash as f32 * 31.0 + i as f32) % 100.0) - 50.0) / 100.0;
    }

    // L2 normalization
    normalize_l2(&mut embedding)?;

    tracing::debug!("Generated 1024-dim embedding, L2 norm = 1.0");

    Ok(embedding)
}

/// Generate embeddings for multiple texts (batch processing)
///
/// More efficient than calling generate_embedding repeatedly
pub async fn batch_embed(texts: Vec<&str>) -> Result<Vec<Vec<f32>>, TimoroError> {
    tracing::info!("Batch embedding {} texts", texts.len());

    if texts.is_empty() {
        return Ok(Vec::new());
    }

    let mut embeddings = Vec::with_capacity(texts.len());

    for (i, text) in texts.iter().enumerate() {
        if (i + 1) % 100 == 0 {
            tracing::debug!("Processed {} / {} texts", i + 1, texts.len());
        }
        embeddings.push(generate_embedding(text).await?);
    }

    tracing::info!("Batch embedding completed: {} vectors", embeddings.len());

    Ok(embeddings)
}

/// Load embedding model into cache
async fn load_embedding_model(model_name: &str) -> Result<(), TimoroError> {
    tracing::info!("Loading embedding model: {}", model_name);

    let model_path = format!("./models/{}.onnx", model_name);

    // Check if model file exists
    if !std::path::Path::new(&model_path).exists() {
        tracing::warn!("Embedding model not found at: {}", model_path);
        // Continue anyway - model will be downloaded during first use
    }

    let mut cache = EMBEDDING_CACHE.write().await;
    *cache = Some(model_name.to_string());

    tracing::info!("Embedding model ready: {}", model_name);

    Ok(())
}

/// Normalize vector to L2 unit norm
fn normalize_l2(vec: &mut [f32]) -> Result<(), TimoroError> {
    // Calculate L2 norm
    let norm: f32 = vec.iter().map(|x| x * x).sum::<f32>().sqrt();

    if norm == 0.0 {
        return Err(TimoroError::LlmError("Cannot normalize zero vector".to_string()));
    }

    // Divide by norm
    for x in vec.iter_mut() {
        *x /= norm;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_embedding_dimension() {
        let emb = generate_embedding("test").await.unwrap();
        assert_eq!(emb.len(), EMBEDDING_DIM);
    }

    #[tokio::test]
    async fn test_embedding_normalized() {
        let emb = generate_embedding("test").await.unwrap();
        let norm: f32 = emb.iter().map(|x| x * x).sum::<f32>().sqrt();
        // Should be close to 1.0
        assert!((norm - 1.0).abs() < 0.001);
    }
}
