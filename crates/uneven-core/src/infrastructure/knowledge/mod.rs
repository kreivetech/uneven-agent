//! Knowledge base indexing module
//!
//! Indexes all knowledge sources:
//! - Local files and directories
//! - Code files (Rust, TypeScript, etc.)
//! - Documentation (MD, TXT)
//! - Structured data (MD files with frontmatter)
//!
//! TypeScript layer handles:
//! - Database loading via knex/mongodb
//! - URL fetching via undici

pub mod indexer;
pub mod file_loader;
pub mod database_loader;

use crate::UnevenError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct IndexedDocument {
    pub id: String,
    pub path: String,
    pub content: String,
    pub doc_type: String, // "file", "database", "url"
    pub metadata: std::collections::HashMap<String, String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct IndexStats {
    pub total_documents: usize,
    pub total_chunks: usize,
    pub disk_size: u64,
}

/// Initialize knowledge base
pub async fn init() -> Result<(), UnevenError> {
    Ok(())
}

/// Index all knowledge sources
pub async fn index_all(dirs: Vec<&str>) -> Result<IndexStats, UnevenError> {
    tracing::info!("Starting knowledge base indexing for {} directories", dirs.len());

    let mut ki = indexer::KnowledgeIndexer::new();
    for dir in dirs {
        ki.index_directory(dir).await?;
    }
    Ok(ki.get_stats())
}
