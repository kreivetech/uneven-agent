use napi_derive::napi;
use std::collections::HashMap;
use std::sync::OnceLock;
use crate::infrastructure::knowledge::chunker::{Chunker, Chunk as RustChunk};

static GLOBAL_CHUNKER: OnceLock<Chunker> = OnceLock::new();

#[napi(object)]
pub struct NapiChunk {
    pub id: String,
    pub content: String,
    pub start_line: u32,
    pub end_line: u32,
    pub metadata: HashMap<String, String>,
}

impl From<RustChunk> for NapiChunk {
    fn from(c: RustChunk) -> Self {
        Self {
            id: c.id,
            content: c.content,
            start_line: c.start_line as u32,
            end_line: c.end_line as u32,
            metadata: c.metadata,
        }
    }
}

#[napi]
pub fn chunk_document_native(
    content: String,
    doc_id: String,
    max_tokens: u32,
    overlap_tokens: u32,
    file_type: String,
    metadata: HashMap<String, String>,
    tokenizer_path: Option<String>,
) -> Vec<NapiChunk> {
    let chunker = GLOBAL_CHUNKER.get_or_init(|| {
        Chunker::new(tokenizer_path.as_deref())
    });

    let chunks = chunker.chunk_document(
        &content,
        &doc_id,
        max_tokens as usize,
        overlap_tokens as usize,
        &file_type,
        &metadata,
    );
    
    chunks.into_iter().map(NapiChunk::from).collect()
}
