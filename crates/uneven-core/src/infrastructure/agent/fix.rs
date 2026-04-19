//! Fix generation and application module
//!
//! Reads files, generates patches using the similar crate for diffs,
//! and applies changes surgically.

use std::path::{Component, Path};
use crate::UnevenError;

pub fn generate_patch(
    file_path: &str,
    original: &str,
    fixed: &str,
) -> Result<String, UnevenError> {
    tracing::debug!("Generating patch for: {}", file_path);
    let diff = similar::TextDiff::from_lines(original, fixed);
    let old_header = format!("a/{}", file_path);
    let new_header = format!("b/{}", file_path);
    Ok(format!("{}", diff.unified_diff().header(&old_header, &new_header)))
}

pub async fn apply_patch(file_path: &str, original: &str, fixed: &str) -> Result<(), UnevenError> {
    tracing::info!("Applying patch to: {}", file_path);

    if Path::new(file_path).components().any(|c| c == Component::ParentDir) {
        return Err(UnevenError::AgentError(format!(
            "Refusing to write to path with traversal component: {}",
            file_path
        )));
    }

    if original == fixed {
        return Ok(());
    }

    let current = tokio::fs::read_to_string(file_path)
        .await
        .map_err(|e| UnevenError::AgentError(format!("Failed to read file: {}", e)))?;

    if current != original {
        return Err(UnevenError::AgentError(format!(
            "File '{}' has diverged from expected snapshot — refusing to overwrite",
            file_path
        )));
    }

    let tmp_path = format!("{}.tmp", file_path);
    tokio::fs::write(&tmp_path, fixed)
        .await
        .map_err(|e| UnevenError::AgentError(format!("Failed to write temp file: {}", e)))?;

    tokio::fs::rename(&tmp_path, file_path)
        .await
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp_path);
            UnevenError::AgentError(format!("Failed to rename temp file: {}", e))
        })
}
