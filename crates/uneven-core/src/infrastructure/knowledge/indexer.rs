//! Indexer orchestrator
//!
//! Coordinates the indexing of all knowledge sources,
//! generates embeddings, and stores in vector store.

use std::collections::VecDeque;
use std::path::{Component, PathBuf};
use crate::UnevenError;
use super::{IndexStats, IndexedDocument};
use super::file_loader::FileLoader;

pub struct KnowledgeIndexer {
    documents: Vec<IndexedDocument>,
}

impl KnowledgeIndexer {
    pub fn new() -> Self {
        KnowledgeIndexer { documents: Vec::new() }
    }

    pub async fn index_directory(&mut self, dir_path: &str) -> Result<(), UnevenError> {
        tracing::info!("Indexing directory: {}", dir_path);

        if PathBuf::from(dir_path)
            .components()
            .any(|c| c == Component::ParentDir)
        {
            return Err(UnevenError::KnowledgeError(format!(
                "Refusing to index path with traversal component: {}",
                dir_path
            )));
        }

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
                // Use entry.file_type() instead of path.is_dir() to avoid following symlinks
                // and prevent infinite loops with circular symlinks.
                let file_type = entry.file_type().await.map_err(|e| {
                    UnevenError::KnowledgeError(format!("Failed to get file type: {}", e))
                })?;
                let path = entry.path();
                if file_type.is_dir() {
                    queue.push_back(path);
                } else if file_type.is_file() && loader.is_supported(&path) {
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
        let content = FileLoader::new()
            .load_file(std::path::Path::new(file_path))
            .await?;
        self.documents.push(IndexedDocument {
            id: file_path.to_string(),
            path: file_path.to_string(),
            content,
            doc_type: "file".to_string(),
            metadata: std::collections::HashMap::new(),
        });
        Ok(())
    }

    pub fn get_stats(&self) -> IndexStats {
        IndexStats {
            total_documents: self.documents.len(),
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
