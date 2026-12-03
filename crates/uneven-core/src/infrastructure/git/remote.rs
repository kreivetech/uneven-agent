use crate::UnevenError;
use std::process::Command;

fn run_git(repo_path: &str, args: &[&str]) -> Result<String, UnevenError> {
    let output = Command::new("git")
        .args(args)
        .current_dir(repo_path)
        .output()
        .map_err(|e| UnevenError::GitError(format!("Failed to execute git: {}", e)))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if stderr.is_empty() { stdout } else { stderr };
        return Err(UnevenError::GitError(format!("Git command failed: {}", detail)));
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

/// Fetches updates and pruned refs from all configured remotes.
pub fn fetch_remotes(repo_path: &str) -> Result<String, UnevenError> {
    run_git(repo_path, &["fetch", "--all", "--prune"])
}

/// Pushes a local branch to the specified remote (optionally setting upstream `-u`).
pub fn push_branch(
    repo_path: &str,
    remote: &str,
    branch: &str,
    set_upstream: bool,
) -> Result<String, UnevenError> {
    if set_upstream {
        run_git(repo_path, &["push", "-u", remote, branch])
    } else {
        run_git(repo_path, &["push", remote, branch])
    }
}

/// Pulls updates for the specified remote and branch.
pub fn pull_branch(repo_path: &str, remote: &str, branch: &str) -> Result<String, UnevenError> {
    run_git(repo_path, &["pull", remote, branch])
}

/// Deletes a branch on the specified remote (`git push <remote> --delete <branch>`).
pub fn delete_remote_branch(
    repo_path: &str,
    remote: &str,
    branch: &str,
) -> Result<String, UnevenError> {
    run_git(repo_path, &["push", remote, "--delete", branch])
}
