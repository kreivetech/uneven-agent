//! Indexer orchestrator
//!
//! Coordinates the indexing of all knowledge sources,
//! generates embeddings, and stores in vector store.

use std::collections::VecDeque;
use std::path::{Component, PathBuf};
use crate::UnevenError;
use super::{IndexStats, IndexedDocument};
use super::file_loader::FileLoader;

pub struct KnowledgeIndexer;

impl KnowledgeIndexer {
    pub fn new() -> Self {
        KnowledgeIndexer
    }

    /// Indexes a directory and calls `on_doc` for each file found.
    /// This prevents buffering all documents in RAM, making it suitable for large projects.
    pub async fn index_directory<F>(
        &self, 
        dir_path: &str, 
        mut on_doc: F
    ) -> Result<IndexStats, UnevenError> 
    where
        F: FnMut(IndexedDocument) -> Result<(), UnevenError>
    {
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

        let mut stats = IndexStats {
            total_documents: 0,
            total_chunks: 0,
            disk_size: 0,
        };

        while let Some(dir) = queue.pop_front() {
            let mut entries = tokio::fs::read_dir(&dir).await.map_err(|e| {
                UnevenError::KnowledgeError(format!("Failed to read dir {:?}: {}", dir, e))
            })?;

            while let Some(entry) = entries
                .next_entry()
                .await
                .map_err(|e| UnevenError::KnowledgeError(format!("Failed to read entry: {}", e)))?
            {
                let file_type = entry.file_type().await.map_err(|e| {
                    UnevenError::KnowledgeError(format!("Failed to get file type: {}", e))
                })?;
                
                let path = entry.path();
                if file_type.is_dir() {
                    queue.push_back(path);
                } else if file_type.is_file() && loader.is_supported(&path) {
                    if let Some(path_str) = path.to_str() {
                        let doc = self.load_single_doc(path_str).await?;
                        stats.total_documents += 1;
                        stats.disk_size += doc.content.len() as u64;
                        on_doc(doc)?;
                    }
                }
            }
        }

        Ok(stats)
    }

    async fn load_single_doc(&self, file_path: &str) -> Result<IndexedDocument, UnevenError> {
        tracing::debug!("Loading file for index: {}", file_path);
        let content = FileLoader::new()
            .load_file(std::path::Path::new(file_path))
            .await?;
            
        Ok(IndexedDocument {
            id: file_path.to_string(),
            path: file_path.to_string(),
            content,
            doc_type: "file".to_string(),
            metadata: std::collections::HashMap::new(),
        })
    }
}

impl Default for KnowledgeIndexer {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;

    #[tokio::test]
    async fn test_index_directory_streaming() -> Result<(), UnevenError> {
        let test_dir = "test_knowledge_streaming";
        let _ = fs::remove_dir_all(test_dir);
        fs::create_dir_all(test_dir).map_err(|e| UnevenError::KnowledgeError(e.to_string()))?;

        // Create 3 test files
        for i in 1..=3 {
            let path = format!("{}/file{}.ts", test_dir, i);
            let mut file = fs::File::create(path).map_err(|e| UnevenError::KnowledgeError(e.to_string()))?;
            writeln!(file, "console.log('file {}')", i).map_err(|e| UnevenError::KnowledgeError(e.to_string()))?;
        }

        let indexer = KnowledgeIndexer::new();
        let mut visited_files = 0;
        
        let stats = indexer.index_directory(test_dir, |_doc| {
            visited_files += 1;
            Ok(())
        }).await?;

        assert_eq!(visited_files, 3);
        assert_eq!(stats.total_documents, 3);
        assert!(stats.disk_size > 0);

        fs::remove_dir_all(test_dir).map_err(|e| UnevenError::KnowledgeError(e.to_string()))?;
        Ok(())
    }

    #[tokio::test]
    async fn test_refuse_traversal_component() {
        let indexer = KnowledgeIndexer::new();
        let result = indexer.index_directory("../outside", |_| Ok(())).await;
        assert!(result.is_err());
    }
}
