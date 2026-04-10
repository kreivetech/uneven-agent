//! Fix generation and application module
//!
//! Reads files, generates patches using the similar crate for diffs,
//! and applies changes surgically.

use crate::error::UnevenError;

pub async fn generate_patch(
    file_path: &str,
    original: &str,
    fixed: &str,
) -> Result<String, UnevenError> {
    tracing::debug!("Generating patch for: {}", file_path);

    // Use similar crate to generate unified diff
    let diff = similar::TextDiff::from_lines(original, fixed);

    let mut patch = String::new();
    for change in diff.iter_all_changes() {
        patch.push_str(&format!("{}", change));
    }

    Ok(patch)
}

pub async fn apply_patch(file_path: &str, _original: &str, fixed: &str) -> Result<(), UnevenError> {
    tracing::info!("Applying patch to: {}", file_path);

    tokio::fs::write(file_path, fixed)
        .await
        .map_err(|e| UnevenError::AgentError(format!("Failed to write file: {}", e)))
}
