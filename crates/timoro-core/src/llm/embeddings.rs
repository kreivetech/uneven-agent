//! Embedding generation module
//!
//! Generates embeddings from text using local models via Candle.
//! Embeddings are used for semantic search in the vector store.

use crate::error::TimoroError;

pub async fn generate_embedding(text: &str) -> Result<Vec<f32>, TimoroError> {
    tracing::debug!("Generating embedding for text of length: {}", text.len());
    // To be implemented with candle + tokenizers
    Ok(vec![0.0; 384])
}

pub async fn batch_embed(texts: Vec<&str>) -> Result<Vec<Vec<f32>>, TimoroError> {
    tracing::info!("Batch embedding {} texts", texts.len());
    let mut embeddings = Vec::new();
    for text in texts {
        embeddings.push(generate_embedding(text).await?);
    }
    Ok(embeddings)
}
