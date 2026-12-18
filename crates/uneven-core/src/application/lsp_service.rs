use crate::infrastructure::lsp;
use crate::UnevenError;
use std::path::{Path, PathBuf};

/// Application service for language-agnostic LSP hover documentation and config management.
pub struct LspService;

impl LspService {
    /// Ensures `~/.uneven/config/lsp.json` exists and returns its path.
    pub fn ensure_config_path() -> Result<PathBuf, UnevenError> {
        Ok(lsp::ensure_default_lsp_config()?)
    }

    /// Pre-warms the project's primary LSP server when a project is selected.
    pub async fn warmup_project(project_dir: &Path) {
        lsp::warmup_project(project_dir).await;
    }

    /// Stops all active LSP sessions when switching or closing projects.
    pub async fn shutdown_all() {
        lsp::shutdown_all().await;
    }

    /// Notifies the LSP server when a file tab is opened in the editor.
    pub async fn did_open(file_path: &Path, content: &str) {
        lsp::did_open(file_path, content).await;
    }

    /// Notifies the LSP server when an open file's content changes.
    pub async fn did_change(file_path: &Path, content: &str) {
        lsp::did_change(file_path, content).await;
    }

    /// Returns the sorted list of language IDs currently indexing.
    pub fn active_indexing_languages() -> Vec<String> {
        lsp::active_indexing_languages()
    }

    /// Subscribes to changes in actively indexing LSP language IDs.
    pub fn subscribe_indexing() -> tokio::sync::watch::Receiver<Vec<String>> {
        lsp::subscribe_indexing()
    }

    /// Queries hover documentation for `(line, character)` at `file_path`.
    pub async fn hover(
        file_path: &Path,
        line: u32,
        character: u32,
    ) -> Result<Option<String>, UnevenError> {
        lsp::hover_at(file_path, line, character).await
    }
}
