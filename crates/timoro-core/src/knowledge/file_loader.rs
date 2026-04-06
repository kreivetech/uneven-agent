//! File loader module
//!
//! Loads and parses various file types:
//! - Source code: Rust, TypeScript, JavaScript, Python, etc.
//! - Documentation: Markdown, plain text
//! - Structured: YAML, JSON, TOML

use crate::error::TimoroError;
use std::path::Path;

pub struct FileLoader {
    supported_extensions: Vec<String>,
}

impl FileLoader {
    pub fn new() -> Self {
        FileLoader {
            supported_extensions: vec![
                "rs".to_string(),
                "ts".to_string(),
                "tsx".to_string(),
                "js".to_string(),
                "jsx".to_string(),
                "py".to_string(),
                "go".to_string(),
                "java".to_string(),
                "cpp".to_string(),
                "c".to_string(),
                "md".to_string(),
                "txt".to_string(),
                "json".to_string(),
                "yaml".to_string(),
                "yml".to_string(),
                "toml".to_string(),
            ],
        }
    }

    pub async fn load_file(&self, path: &Path) -> Result<String, TimoroError> {
        tokio::fs::read_to_string(path)
            .await
            .map_err(|e| TimoroError::KnowledgeError(format!("Failed to read file: {}", e)))
    }

    pub fn is_supported(&self, path: &Path) -> bool {
        if let Some(ext) = path.extension() {
            let ext_str = ext.to_string_lossy().to_string();
            self.supported_extensions.contains(&ext_str)
        } else {
            false
        }
    }
}

impl Default for FileLoader {
    fn default() -> Self {
        Self::new()
    }
}
