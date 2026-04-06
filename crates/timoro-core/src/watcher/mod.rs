//! Terminal and file watcher module
//!
//! Monitors running processes and file system changes:
//! - Terminal stdout/stderr capturing via tokio::process
//! - File system events via notify crate
//! - Error extraction from logs

pub mod terminal;
pub mod error_parser;

use crate::error::TimoroError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ErrorEvent {
    pub file: String,
    pub line: usize,
    pub column: usize,
    pub message: String,
    pub stack_trace: String,
}

/// Initialize watcher
pub async fn init() -> Result<(), TimoroError> {
    Ok(())
}

/// Start watching directory for changes
pub async fn watch_directory(path: &str) -> Result<(), TimoroError> {
    tracing::info!("Watching directory: {}", path);
    Ok(())
}
