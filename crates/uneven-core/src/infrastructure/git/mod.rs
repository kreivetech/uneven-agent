//! Native Git operations using libgit2.
//!
//! Provides high-performance access to repository history, diffs, and status.

use crate::UnevenError;
use git2::{Repository, DiffOptions, Oid, StatusOptions};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct GitCommit {
    pub id: String,
    pub author: String,
    pub message: String,
    pub time: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GitDiff {
    pub files: Vec<String>,
    pub patch: String,
}

/// Get the commit history of a repository.
pub fn get_history(repo_path: &str, limit: usize) -> Result<Vec<GitCommit>, UnevenError> {
    let repo = Repository::discover(repo_path)
        .map_err(|e| UnevenError::GitError(format!("Failed to find repo: {}", e)))?;
    
    let mut revwalk = repo.revwalk()
        .map_err(|e| UnevenError::GitError(format!("Failed to create revwalk: {}", e)))?;
    
    revwalk.push_head()
        .map_err(|e| UnevenError::GitError(format!("Failed to push HEAD to revwalk: {}", e)))?;
    
    let commits = revwalk
        .take(limit)
        .filter_map(|id| {
            let id = id.ok()?;
            let commit = repo.find_commit(id).ok()?;
            let author = commit.author().name()?.to_string();
            let message = commit.message()?.trim().to_string();
            
            Some(GitCommit {
                id: id.to_string(),
                author,
                message,
                time: commit.time().seconds(),
            })
        })
        .collect();
    
    Ok(commits)
}

/// Get the diff of staged changes.
pub fn get_staged_diff(repo_path: &str) -> Result<GitDiff, UnevenError> {
    let repo = Repository::discover(repo_path)
        .map_err(|e| UnevenError::GitError(format!("Failed to find repo: {}", e)))?;
    
    let head = repo.head()
        .and_then(|h| h.peel_to_tree())
        .ok(); // Might be an empty repo
    
    let mut opts = DiffOptions::new();
    let diff = repo.diff_tree_to_index(head.as_ref(), None, Some(&mut opts))
        .map_err(|e| UnevenError::GitError(format!("Failed to generate diff: {}", e)))?;
    
    let mut files = Vec::new();
    let mut patch = String::new();
    
    diff.print(git2::DiffFormat::Patch, |delta, _hunk, line| {
        if let Some(path) = delta.new_file().path().and_then(|p| p.to_str()) {
            if !files.contains(&path.to_string()) {
                files.push(path.to_string());
            }
        }
        
        let origin = line.origin();
        if origin == '+' || origin == '-' || origin == ' ' {
            patch.push(origin);
        }
        
        if let Ok(content) = std::str::from_utf8(line.content()) {
            patch.push_str(content);
        }
        true
    }).map_err(|e| UnevenError::GitError(format!("Failed to format diff: {}", e)))?;
    
    Ok(GitDiff { files, patch })
}

/// Get the list of modified (unstaged) files.
pub fn get_status(repo_path: &str) -> Result<Vec<String>, UnevenError> {
    let repo = Repository::discover(repo_path)
        .map_err(|e| UnevenError::GitError(format!("Failed to find repo: {}", e)))?;
    
    let mut opts = StatusOptions::new();
    opts.include_untracked(true);
    
    let statuses = repo.statuses(Some(&mut opts))
        .map_err(|e| UnevenError::GitError(format!("Failed to get statuses: {}", e)))?;
    
    let files = statuses.iter()
        .filter_map(|entry| entry.path().map(|p| p.to_string()))
        .collect();
    
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn test_get_history() {
        let repo_path = env::current_dir().unwrap();
        let repo_str = repo_path.to_str().unwrap();
        let history = get_history(repo_str, 5).unwrap();
        assert!(!history.is_empty());
        println!("Last commit: {}", history[0].message);
    }

    #[test]
    fn test_get_status() {
        let repo_path = env::current_dir().unwrap();
        let repo_str = repo_path.to_str().unwrap();
        let status = get_status(repo_str).unwrap();
        // Since we are editing files, status should likely not be empty
        println!("Modified files: {:?}", status);
    }
}
