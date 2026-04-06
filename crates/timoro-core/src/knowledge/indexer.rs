//! Indexer orchestrator
//!
//! Coordinates the indexing of all knowledge sources,
//! generates embeddings, and stores in vector store.

use crate::error::TimoroError;
use super::IndexStats;

pub struct KnowledgeIndexer {
    indexed_count: usize,
}

impl KnowledgeIndexer {
    pub fn new() -> Self {
        KnowledgeIndexer { indexed_count: 0 }
    }

    pub async fn index_directory(&mut self, dir_path: &str) -> Result<(), TimoroError> {
        tracing::info!("Indexing directory: {}", dir_path);

        // Walk directory and index supported files
        let path = std::path::Path::new(dir_path);
        if !path.is_dir() {
            return Err(TimoroError::KnowledgeError(format!(
                "Path is not a directory: {}",
                dir_path
            )));
        }

        Ok(())
    }

    pub async fn index_file(&mut self, file_path: &str) -> Result<(), TimoroError> {
        tracing::debug!("Indexing file: {}", file_path);
        self.indexed_count += 1;
        Ok(())
    }

    pub fn get_stats(&self) -> IndexStats {
        IndexStats {
            total_documents: self.indexed_count,
            total_chunks: 0,
            disk_size: 0,
        }
    }
}

impl Default for KnowledgeIndexer {
    fn default() -> Self {
        Self::new()
    }
}
