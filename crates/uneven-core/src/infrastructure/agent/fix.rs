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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_patch_basic() {
        let original = "fn main() {\n    println!(\"hello\");\n}\n";
        let fixed = "fn main() {\n    println!(\"world\");\n}\n";
        let patch = generate_patch("main.rs", original, fixed).unwrap();
        assert!(patch.contains("-    println!(\"hello\");"));
        assert!(patch.contains("+    println!(\"world\");"));
        assert!(patch.contains("--- a/main.rs"));
        assert!(patch.contains("+++ b/main.rs"));
    }

    #[tokio::test]
    async fn test_apply_patch_lifecycle() {
        let tmp_file = std::env::temp_dir().join(format!("un-fix-{}", std::time::UNIX_EPOCH.elapsed().unwrap().as_nanos()));
        let path = tmp_file.to_str().unwrap();
        
        let original = "line1\nline2\n";
        let fixed = "line1\nfixed2\n";
        
        tokio::fs::write(path, original).await.unwrap();
        
        // Success
        apply_patch(path, original, fixed).await.unwrap();
        let current = tokio::fs::read_to_string(path).await.unwrap();
        assert_eq!(current, fixed);
        
        // No-op (original == fixed)
        apply_patch(path, fixed, fixed).await.unwrap();
        
        // Divergence detection
        let err = apply_patch(path, "stale content", "new").await.unwrap_err();
        assert!(err.to_string().contains("diverged"));
        
        // Path traversal denial
        let err_traversal = apply_patch("../../etc/passwd", "original", "fixed").await.unwrap_err();
        assert!(err_traversal.to_string().contains("traversal"));
        
        tokio::fs::remove_file(path).await.unwrap();
    }
}
