use crate::UnevenError;
use once_cell::sync::Lazy;
use std::sync::atomic::{AtomicBool, Ordering};

pub mod fallback;
pub mod candle;

pub use fallback::{EMBEDDING_DIM, hash_embed};

const MODEL_PATH:      &str = "./models/embeddings/model.safetensors";
const TOKENIZER_PATH:  &str = "./models/embeddings/tokenizer.json";
const CONFIG_PATH:     &str = "./models/embeddings/config.json";

#[cfg(feature = "llm")]
static BERT: Lazy<std::sync::RwLock<Option<candle::BertState>>> =
    Lazy::new(|| std::sync::RwLock::new(None));

static MODEL_INIT_DONE: Lazy<AtomicBool> =
    Lazy::new(|| AtomicBool::new(false));

#[cfg(feature = "llm")]
fn read_bert() -> std::sync::RwLockReadGuard<'static, Option<candle::BertState>> {
    BERT.read().unwrap_or_else(|e| {
        tracing::warn!("Embeddings: BERT read-lock poisoned — recovering");
        e.into_inner()
    })
}

#[cfg(feature = "llm")]
fn write_bert() -> std::sync::RwLockWriteGuard<'static, Option<candle::BertState>> {
    BERT.write().unwrap_or_else(|e| {
        tracing::warn!("Embeddings: BERT write-lock poisoned — recovering");
        e.into_inner()
    })
}

pub async fn init_embeddings() -> Result<(), UnevenError> {
    // Skip entirely if BERT is already loaded — handles re-init calls cleanly.
    #[cfg(feature = "llm")]
    if read_bert().is_some() {
        return Ok(());
    }

    // Gate concurrent inits; reset on failure so retry is possible after model download.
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
            tracing::info!("Embeddings: loading Candle BERT");
            match candle::try_load(MODEL_PATH, TOKENIZER_PATH, CONFIG_PATH) {
                Ok(state) => {
                    *write_bert() = Some(state);
                    tracing::info!("Embeddings: BERT model loaded");
                }
                Err(e) => {
                    MODEL_INIT_DONE.store(false, Ordering::Release);
                    tracing::warn!("Embeddings: BERT load failed — using fallback ({e})");
                }
            }
        } else {
            // Files not yet downloaded; reset so next init call retries after download.
            MODEL_INIT_DONE.store(false, Ordering::Release);
        }
    }
    #[cfg(not(feature = "llm"))]
    MODEL_INIT_DONE.store(false, Ordering::Release);

    Ok(())
}

pub async fn generate_embedding(text: &str) -> Result<Vec<f32>, UnevenError> {
    if text.is_empty() { return Err(UnevenError::LlmError("Empty text".into())); }

    #[cfg(feature = "llm")]
    {
        let result = tokio::task::block_in_place(|| {
            let guard = read_bert();
            guard.as_ref().map(|state| candle::embed_text(text, state))
        });
        if let Some(embed_result) = result {
            return embed_result.map_err(|e| UnevenError::LlmError(format!("BERT failed: {e}")));
        }
    }
    Ok(hash_embed(text))
}

pub async fn batch_embed(texts: Vec<&str>) -> Result<Vec<Vec<f32>>, UnevenError> {
    use rayon::prelude::*;
    tokio::task::block_in_place(|| {
        texts.par_iter().map(|t| embed_sync(t)).collect()
    })
}

fn embed_sync(text: &str) -> Result<Vec<f32>, UnevenError> {
    if text.is_empty() { return Err(UnevenError::LlmError("Empty text".into())); }
    #[cfg(feature = "llm")]
    {
        let guard = read_bert();
        if let Some(state) = guard.as_ref() {
            return candle::embed_text(text, state).map_err(|e| UnevenError::LlmError(format!("BERT failed: {e}")));
        }
    }
    Ok(hash_embed(text))
}

pub fn is_real_model_loaded() -> bool {
    #[cfg(feature = "llm")]
    { read_bert().is_some() }
    #[cfg(not(feature = "llm"))]
    false
}
