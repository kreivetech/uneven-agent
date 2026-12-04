use crate::infrastructure::git::{
    self, GitRepoSnapshot,
};
use crate::UnevenError;

/// Async application facade wrapping deterministic Git operations on `spawn_blocking`
/// so desktop UI and async callers never block the main runtime thread.
pub struct GitService;

impl GitService {
    pub async fn get_snapshot(
        repo_path: String,
        commit_limit: usize,
    ) -> Result<GitRepoSnapshot, UnevenError> {
        tokio::task::spawn_blocking(move || git::get_repo_snapshot(&repo_path, commit_limit))
            .await
            .map_err(|e| UnevenError::GitError(format!("Git snapshot task failed: {}", e)))?
    }

    pub async fn get_file_diff(repo_path: String, rel_path: String) -> Result<String, UnevenError> {
        tokio::task::spawn_blocking(move || git::get_file_diff(&repo_path, &rel_path))
            .await
            .map_err(|e| UnevenError::GitError(format!("Git diff task failed: {}", e)))?
    }

    pub async fn get_commit_details(
        repo_path: String,
        commit_id: String,
    ) -> Result<String, UnevenError> {
        tokio::task::spawn_blocking(move || git::get_commit_details(&repo_path, &commit_id))
            .await
            .map_err(|e| UnevenError::GitError(format!("Git commit details task failed: {}", e)))?
    }

    pub async fn create_branch(
        repo_path: String,
        name: String,
        checkout: bool,
    ) -> Result<(), UnevenError> {
        tokio::task::spawn_blocking(move || git::create_branch(&repo_path, &name, checkout))
            .await
            .map_err(|e| UnevenError::GitError(format!("Create branch task failed: {}", e)))?
    }

    pub async fn checkout_branch(repo_path: String, name: String) -> Result<(), UnevenError> {
        tokio::task::spawn_blocking(move || git::checkout_branch(&repo_path, &name))
            .await
            .map_err(|e| UnevenError::GitError(format!("Checkout task failed: {}", e)))?
    }

    pub async fn delete_branch(
        repo_path: String,
        name: String,
        force: bool,
    ) -> Result<(), UnevenError> {
        tokio::task::spawn_blocking(move || git::delete_branch(&repo_path, &name, force))
            .await
            .map_err(|e| UnevenError::GitError(format!("Delete branch task failed: {}", e)))?
    }

    pub async fn stage_file(repo_path: String, rel_path: String) -> Result<(), UnevenError> {
        tokio::task::spawn_blocking(move || git::stage_file(&repo_path, &rel_path))
            .await
            .map_err(|e| UnevenError::GitError(format!("Stage file task failed: {}", e)))?
    }

    pub async fn unstage_file(repo_path: String, rel_path: String) -> Result<(), UnevenError> {
        tokio::task::spawn_blocking(move || git::unstage_file(&repo_path, &rel_path))
            .await
            .map_err(|e| UnevenError::GitError(format!("Unstage file task failed: {}", e)))?
    }

    pub async fn stage_all(repo_path: String) -> Result<(), UnevenError> {
        tokio::task::spawn_blocking(move || git::stage_all(&repo_path))
            .await
            .map_err(|e| UnevenError::GitError(format!("Stage all task failed: {}", e)))?
    }

    pub async fn commit(repo_path: String, message: String) -> Result<String, UnevenError> {
        tokio::task::spawn_blocking(move || git::commit_changes(&repo_path, &message))
            .await
            .map_err(|e| UnevenError::GitError(format!("Commit task failed: {}", e)))?
    }

    pub async fn fetch(repo_path: String) -> Result<String, UnevenError> {
        tokio::task::spawn_blocking(move || git::fetch_remotes(&repo_path))
            .await
            .map_err(|e| UnevenError::GitError(format!("Fetch task failed: {}", e)))?
    }

    pub async fn push(
        repo_path: String,
        remote: String,
        branch: String,
        set_upstream: bool,
    ) -> Result<String, UnevenError> {
        tokio::task::spawn_blocking(move || {
            git::push_branch(&repo_path, &remote, &branch, set_upstream)
        })
        .await
        .map_err(|e| UnevenError::GitError(format!("Push task failed: {}", e)))?
    }

    pub async fn pull(
        repo_path: String,
        remote: String,
        branch: String,
    ) -> Result<String, UnevenError> {
        tokio::task::spawn_blocking(move || git::pull_branch(&repo_path, &remote, &branch))
            .await
            .map_err(|e| UnevenError::GitError(format!("Pull task failed: {}", e)))?
    }

    pub async fn delete_remote_branch(
        repo_path: String,
        remote: String,
        branch: String,
    ) -> Result<String, UnevenError> {
        tokio::task::spawn_blocking(move || {
            git::delete_remote_branch(&repo_path, &remote, &branch)
        })
        .await
        .map_err(|e| UnevenError::GitError(format!("Delete remote branch task failed: {}", e)))?
    }
}
