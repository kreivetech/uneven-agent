use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::infrastructure::{retrieval, knowledge};
use super::types::NapiRetrievalResult;

#[napi]
pub async fn retrieval_search(embedding: Vec<f64>, top_k: u32) -> Result<NapiRetrievalResult> {
    let embedding_f32: Vec<f32> = embedding.into_iter().map(|x| x as f32).collect();
    let results = retrieval::semantic_search(embedding_f32, top_k as usize).await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Search failed: {}", e)))?;
    Ok(NapiRetrievalResult {
        documents: results.documents,
        scores: results.scores.into_iter().map(|x| x as f64).collect(),
    })
}

#[napi]
pub async fn store_document(
    doc_id: String,
    doc_path: String,
    doc_content: String,
    doc_type: String,
    embedding: Vec<f64>,
) -> Result<()> {
    let embedding_f32: Vec<f32> = embedding.into_iter().map(|x| x as f32).collect();
    let doc = retrieval::StoredDocument { id: doc_id, path: doc_path, content: doc_content, doc_type };
    retrieval::add_documents(vec![(doc, embedding_f32)]).await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Store failed: {}", e)))
}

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
                "store_documents_batch: mismatched vector lengths (ids={}, paths={}, contents={}, types={}, embeddings={})",
                n, doc_paths.len(), doc_contents.len(), doc_types.len(), embeddings.len()
            ),
        ));
    }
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
    retrieval::add_documents(docs).await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Batch store failed: {}", e)))
}

#[napi]
pub async fn flush_vector_store() -> Result<()> {
    retrieval::flush_store().await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Flush failed: {}", e)))
}

#[napi]
pub async fn load_file_content(path: String) -> Result<String> {
    let p = std::path::Path::new(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
    
    let engine = super::ENGINE.get().ok_or_else(|| Error::new(Status::GenericFailure, "Engine not initialized"))?;
    let config = engine.get_config().await;
    
    let security = std::sync::Arc::new(crate::infrastructure::security::SecurityContext::new(
        config.security.blocked_columns.clone(),
        config.security.blocked_tables.clone(),
    ));

    match ext.to_lowercase().as_str() {
        "csv" => {
            let loader = knowledge::document_loader::DocumentLoader::new(security);
            loader.load_csv(p).await.map_err(|e| Error::new(Status::GenericFailure, e.to_string()))
        }
        "xlsx" | "xls" | "ods" => {
            let loader = knowledge::document_loader::DocumentLoader::new(security);
            loader.load_excel(p).await.map_err(|e| Error::new(Status::GenericFailure, e.to_string()))
        }
        "pdf" => {
            let loader = knowledge::document_loader::DocumentLoader::new(security);
            loader.load_pdf(p).await.map_err(|e| Error::new(Status::GenericFailure, e.to_string()))
        }
        _ => {
            knowledge::file_loader::load_file_content(&path).await
                .map_err(|e| Error::new(Status::GenericFailure, format!("Load failed: {}", e)))
        }
    }
}
