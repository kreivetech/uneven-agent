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

/// Load file content by path (public API for napi)
///
/// Reads file from disk and returns entire content as string
pub async fn load_file_content(path: &str) -> Result<String, TimoroError> {
    tracing::debug!("Loading file content from: {}", path);

    let file_path = Path::new(path);

    // Check file exists
    if !file_path.exists() {
        return Err(TimoroError::KnowledgeError(format!(
            "File not found: {}",
            path
        )));
    }

    // Check if file is supported
    let loader = FileLoader::new();
    if !loader.is_supported(file_path) {
        return Err(TimoroError::KnowledgeError(format!(
            "File type not supported: {}",
            path
        )));
    }

    // Load and return content
    loader.load_file(file_path).await
}

impl Default for FileLoader {
    fn default() -> Self {
        Self::new()
    }
}
