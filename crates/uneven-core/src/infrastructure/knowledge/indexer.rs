//! Indexer orchestrator
//!
//! Coordinates the indexing of all knowledge sources,
//! generates embeddings, and stores in vector store.

use std::collections::VecDeque;
use std::path::PathBuf;
use crate::UnevenError;
use super::IndexStats;
use super::file_loader::FileLoader;

pub struct KnowledgeIndexer {
    indexed_count: usize,
}

impl KnowledgeIndexer {
    pub fn new() -> Self {
        KnowledgeIndexer { indexed_count: 0 }
    }

    pub async fn index_directory(&mut self, dir_path: &str) -> Result<(), UnevenError> {
        tracing::info!("Indexing directory: {}", dir_path);

        let root = PathBuf::from(dir_path);
        if !root.is_dir() {
            return Err(UnevenError::KnowledgeError(format!(
                "Path is not a directory: {}",
                dir_path
            )));
        }

        let loader = FileLoader::new();
        let mut queue: VecDeque<PathBuf> = VecDeque::new();
        queue.push_back(root);

        while let Some(dir) = queue.pop_front() {
            let mut entries = tokio::fs::read_dir(&dir).await.map_err(|e| {
                UnevenError::KnowledgeError(format!("Failed to read dir {:?}: {}", dir, e))
            })?;

            while let Some(entry) = entries
                .next_entry()
                .await
                .map_err(|e| UnevenError::KnowledgeError(format!("Failed to read entry: {}", e)))?
            {
                let path = entry.path();
                if path.is_dir() {
                    queue.push_back(path);
                } else if loader.is_supported(&path) {
                    if let Some(path_str) = path.to_str() {
                        self.index_file(path_str).await?;
                    }
                }
            }
        }

        Ok(())
    }

    pub async fn index_file(&mut self, file_path: &str) -> Result<(), UnevenError> {
        tracing::debug!("Indexing file: {}", file_path);
        let loader = FileLoader::new();
        let path = std::path::Path::new(file_path);
        let _content = loader.load_file(path).await?;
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
