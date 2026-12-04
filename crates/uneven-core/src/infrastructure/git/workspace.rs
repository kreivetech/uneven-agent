use super::types::{
    GitBranchInfo, GitCommitNode, GitFileStatus, GitRemoteInfo, GitRepoSnapshot,
};
use crate::UnevenError;
use catfive::{string, Validator};
use git2::{Branch, BranchType, DiffOptions, IndexAddOption, Repository, Status, StatusOptions};
use std::collections::HashMap;
use std::path::Path;

fn open_repo(repo_path: &str) -> Result<Repository, UnevenError> {
    Repository::discover(repo_path)
        .map_err(|e| UnevenError::GitError(format!("Failed to find repo: {}", e)))
}

fn validate_branch_name(name: &str) -> Result<String, UnevenError> {
    let trimmed = name.trim();
    string()
        .min(1)
        .max(120)
        .validate(trimmed)
        .map_err(|e| UnevenError::GitError(format!("Invalid branch name: {}", e)))?;

    if trimmed.contains("..") || trimmed.starts_with('-') || trimmed.contains(' ') {
        return Err(UnevenError::GitError(
            "Branch name cannot contain spaces, '..', or start with '-'.".to_string(),
        ));
    }

    let valid = Branch::name_is_valid(trimmed)
        .map_err(|e| UnevenError::GitError(format!("Invalid branch name: {}", e)))?;
    if !valid {
        return Err(UnevenError::GitError(format!(
            "Invalid Git branch name: '{}'",
            trimmed
        )));
    }

    Ok(trimmed.to_string())
}

fn validate_commit_message(message: &str) -> Result<String, UnevenError> {
    let trimmed = message.trim();
    string()
        .min(1)
        .max(4096)
        .validate(trimmed)
        .map_err(|e| UnevenError::GitError(format!("Invalid commit message: {}", e)))?;
    Ok(trimmed.to_string())
}

fn collect_ref_labels(repo: &Repository) -> HashMap<String, Vec<String>> {
    let mut refs_by_oid: HashMap<String, Vec<String>> = HashMap::new();
    let Ok(references) = repo.references() else {
        return refs_by_oid;
    };
    for reference in references.flatten() {
        let Ok(name) = reference.shorthand() else {
            continue;
        };
        if name == "HEAD" || name.ends_with("/HEAD") {
            continue;
        }
        if let Some(oid) = reference.peel_to_commit().ok().map(|c| c.id().to_string()) {
            refs_by_oid.entry(oid).or_default().push(name.to_string());
        }
    }
    refs_by_oid
}

fn collect_branches(repo: &Repository) -> Vec<GitBranchInfo> {
    let mut out = Vec::new();
    let Ok(branches) = repo.branches(None) else {
        return out;
    };

    for item in branches.flatten() {
        let (branch, btype) = item;
        let Ok(Some(name)) = branch.name() else {
            continue;
        };
        let is_remote = btype == BranchType::Remote;
        if is_remote && name.ends_with("/HEAD") {
            continue;
        }
        let is_current = !is_remote && branch.is_head();
        let target_oid = branch
            .get()
            .target()
            .map(|id| id.to_string())
            .unwrap_or_default();

        let remote_name = if is_remote {
            name.split('/').next().map(|s| s.to_string())
        } else {
            None
        };

        let (upstream, ahead, behind) = if !is_remote {
            if let Ok(up) = branch.upstream() {
                let up_name = up.name().ok().flatten().map(|s| s.to_string());
                let (a, b) = match (branch.get().target(), up.get().target()) {
                    (Some(local_oid), Some(up_oid)) => {
                        repo.graph_ahead_behind(local_oid, up_oid).unwrap_or((0, 0))
                    }
                    _ => (0, 0),
                };
                (up_name, a, b)
            } else {
                (None, 0, 0)
            }
        } else {
            (None, 0, 0)
        };

        out.push(GitBranchInfo {
            name: name.to_string(),
            is_current,
            is_remote,
            remote_name,
            target_oid,
            upstream,
            ahead,
            behind,
        });
    }

    out.sort_by(|a, b| {
        b.is_current
            .cmp(&a.is_current)
            .then(a.is_remote.cmp(&b.is_remote))
            .then(a.name.cmp(&b.name))
    });
    out
}

fn collect_commits(
    repo: &Repository,
    limit: usize,
    refs_by_oid: &HashMap<String, Vec<String>>,
) -> Vec<GitCommitNode> {
    let Ok(mut revwalk) = repo.revwalk() else {
        return Vec::new();
    };
    let _ = revwalk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME);

    // Include all branch heads so the UI can visualize diverged branches
    if let Ok(branches) = repo.branches(None) {
        for (branch, _) in branches.flatten() {
            if let Some(oid) = branch.get().target() {
                let _ = revwalk.push(oid);
            }
        }
    }
    let _ = revwalk.push_head();

    revwalk
        .take(limit)
        .filter_map(|oid_res| {
            let oid = oid_res.ok()?;
            let commit = repo.find_commit(oid).ok()?;
            let id = oid.to_string();
            let short_id = id.chars().take(7).collect();
            let author = commit.author().name().unwrap_or("unknown").to_string();
            let message = commit
                .message()
                .ok()
                .unwrap_or("")
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            let parent_ids = commit.parent_ids().map(|p| p.to_string()).collect();
            let refs = refs_by_oid.get(&id).cloned().unwrap_or_default();

            Some(GitCommitNode {
                id,
                short_id,
                author,
                message,
                time: commit.time().seconds(),
                parent_ids,
                refs,
            })
        })
        .collect()
}

fn collect_changes(repo: &Repository) -> Vec<GitFileStatus> {
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true);

    let Ok(statuses) = repo.statuses(Some(&mut opts)) else {
        return Vec::new();
    };

    let mut changes = Vec::new();
    for entry in statuses.iter() {
        let Ok(path) = entry.path() else {
            continue;
        };
        let s = entry.status();
        let staged = s.intersects(
            Status::INDEX_NEW
                | Status::INDEX_MODIFIED
                | Status::INDEX_DELETED
                | Status::INDEX_RENAMED
                | Status::INDEX_TYPECHANGE,
        );
        let untracked = s.contains(Status::WT_NEW);
        let unstaged = s.intersects(
            Status::WT_MODIFIED
                | Status::WT_DELETED
                | Status::WT_RENAMED
                | Status::WT_TYPECHANGE,
        );

        let status_label = if untracked {
            "??"
        } else if s.intersects(Status::INDEX_NEW) {
            "A"
        } else if s.intersects(Status::INDEX_DELETED | Status::WT_DELETED) {
            "D"
        } else if s.intersects(Status::INDEX_RENAMED | Status::WT_RENAMED) {
            "R"
        } else {
            "M"
        }
        .to_string();

        changes.push(GitFileStatus {
            path: path.to_string(),
            staged,
            unstaged,
            untracked,
            status_label,
        });
    }
    changes
}

fn collect_remotes(repo: &Repository) -> Vec<GitRemoteInfo> {
    let Ok(remotes) = repo.remotes() else {
        return Vec::new();
    };
    remotes
        .iter()
        .filter_map(|name_opt| {
            let name = name_opt.ok()??;
            let remote = repo.find_remote(name).ok()?;
            let url = remote.url().unwrap_or("").to_string();
            let is_github = url.contains("github.com");
            Some(GitRemoteInfo {
                name: name.to_string(),
                url,
                is_github,
            })
        })
        .collect()
}

/// Returns a complete repository snapshot for the Git/GitHub UI panel.
pub fn get_repo_snapshot(
    repo_path: &str,
    commit_limit: usize,
) -> Result<GitRepoSnapshot, UnevenError> {
    let repo = open_repo(repo_path)?;
    let is_detached = repo.head_detached().unwrap_or(false);
    let current_branch = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().ok().map(|s| s.to_string()))
        .unwrap_or_else(|| "HEAD".to_string());

    let refs_by_oid = collect_ref_labels(&repo);
    let branches = collect_branches(&repo);
    let commits = collect_commits(&repo, commit_limit, &refs_by_oid);
    let changes = collect_changes(&repo);
    let remotes = collect_remotes(&repo);

    Ok(GitRepoSnapshot {
        current_branch,
        is_detached,
        branches,
        commits,
        changes,
        remotes,
    })
}

/// Creates a new local branch from `HEAD` and optionally checks it out.
pub fn create_branch(
    repo_path: &str,
    name: &str,
    checkout: bool,
) -> Result<(), UnevenError> {
    let clean_name = validate_branch_name(name)?;
    let repo = open_repo(repo_path)?;
    let head_commit = repo
        .head()
        .and_then(|h| h.peel_to_commit())
        .map_err(|e| UnevenError::GitError(format!("Failed to resolve HEAD commit: {}", e)))?;

    repo.branch(&clean_name, &head_commit, false)
        .map_err(|e| UnevenError::GitError(format!("Failed to create branch: {}", e)))?;

    if checkout {
        checkout_branch(repo_path, &clean_name)?;
    }
    Ok(())
}

/// Checks out an existing local branch.
pub fn checkout_branch(repo_path: &str, name: &str) -> Result<(), UnevenError> {
    let clean_name = validate_branch_name(name)?;
    let repo = open_repo(repo_path)?;
    let refname = format!("refs/heads/{}", clean_name);
    let obj = repo
        .revparse_single(&refname)
        .map_err(|e| UnevenError::GitError(format!("Branch '{}' not found: {}", clean_name, e)))?;

    repo.checkout_tree(&obj, None)
        .map_err(|e| UnevenError::GitError(format!("Checkout failed: {}", e)))?;
    repo.set_head(&refname)
        .map_err(|e| UnevenError::GitError(format!("Failed to update HEAD: {}", e)))?;
    Ok(())
}

/// Deletes a local branch (refusing to delete the currently checked-out branch).
pub fn delete_branch(repo_path: &str, name: &str, force: bool) -> Result<(), UnevenError> {
    let clean_name = validate_branch_name(name)?;
    let repo = open_repo(repo_path)?;
    let mut branch = repo
        .find_branch(&clean_name, BranchType::Local)
        .map_err(|e| UnevenError::GitError(format!("Branch '{}' not found: {}", clean_name, e)))?;

    if branch.is_head() {
        return Err(UnevenError::GitError(
            "Cannot delete the currently active branch.".to_string(),
        ));
    }

    if !force {
        let output = std::process::Command::new("git")
            .args(["branch", "-d", &clean_name])
            .current_dir(repo_path)
            .output()
            .map_err(|e| UnevenError::GitError(format!("Failed to run git branch -d: {}", e)))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(UnevenError::GitError(format!(
                "Failed to delete branch '{}': {}",
                clean_name, err
            )));
        }
        return Ok(());
    }

    branch
        .delete()
        .map_err(|e| UnevenError::GitError(format!("Failed to delete branch: {}", e)))?;
    Ok(())
}

/// Stages a single file path (or marks deletion in the index).
pub fn stage_file(repo_path: &str, rel_path: &str) -> Result<(), UnevenError> {
    let repo = open_repo(repo_path)?;
    let mut index = repo
        .index()
        .map_err(|e| UnevenError::GitError(format!("Failed to open index: {}", e)))?;
    let full_path = repo.workdir().unwrap_or_else(|| Path::new(repo_path)).join(rel_path);
    if full_path.exists() {
        index
            .add_path(Path::new(rel_path))
            .map_err(|e| UnevenError::GitError(format!("Failed to stage '{}': {}", rel_path, e)))?;
    } else {
        index
            .remove_path(Path::new(rel_path))
            .map_err(|e| UnevenError::GitError(format!("Failed to stage deletion '{}': {}", rel_path, e)))?;
    }
    index
        .write()
        .map_err(|e| UnevenError::GitError(format!("Failed to write index: {}", e)))?;
    Ok(())
}

/// Unstages a single file path back to `HEAD` (or removes it from index on unborn `HEAD`).
pub fn unstage_file(repo_path: &str, rel_path: &str) -> Result<(), UnevenError> {
    let repo = open_repo(repo_path)?;
    if let Ok(head_obj) = repo.head().and_then(|h| h.peel(git2::ObjectType::Commit)) {
        repo.reset_default(Some(&head_obj), [rel_path])
            .map_err(|e| UnevenError::GitError(format!("Failed to unstage '{}': {}", rel_path, e)))?;
    } else {
        let mut index = repo
            .index()
            .map_err(|e| UnevenError::GitError(format!("Failed to open index: {}", e)))?;
        index
            .remove_path(Path::new(rel_path))
            .map_err(|e| UnevenError::GitError(format!("Failed to unstage '{}': {}", rel_path, e)))?;
        index
            .write()
            .map_err(|e| UnevenError::GitError(format!("Failed to write index: {}", e)))?;
    }
    Ok(())
}

/// Stages all modified, new, and deleted files in the working tree.
pub fn stage_all(repo_path: &str) -> Result<(), UnevenError> {
    let repo = open_repo(repo_path)?;
    let mut index = repo
        .index()
        .map_err(|e| UnevenError::GitError(format!("Failed to open index: {}", e)))?;
    index
        .add_all(["*"].iter(), IndexAddOption::DEFAULT, None)
        .map_err(|e| UnevenError::GitError(format!("Failed to stage all files: {}", e)))?;
    index
        .update_all(["*"].iter(), None)
        .map_err(|e| UnevenError::GitError(format!("Failed to update index: {}", e)))?;
    index
        .write()
        .map_err(|e| UnevenError::GitError(format!("Failed to write index: {}", e)))?;
    Ok(())
}

/// Commits currently staged changes with a non-empty message (validated via `catfive`).
pub fn commit_changes(repo_path: &str, message: &str) -> Result<String, UnevenError> {
    let clean_msg = validate_commit_message(message)?;
    let repo = open_repo(repo_path)?;
    let mut index = repo
        .index()
        .map_err(|e| UnevenError::GitError(format!("Failed to open index: {}", e)))?;
    let tree_id = index
        .write_tree()
        .map_err(|e| UnevenError::GitError(format!("Failed to write tree: {}", e)))?;
    let tree = repo
        .find_tree(tree_id)
        .map_err(|e| UnevenError::GitError(format!("Failed to find tree: {}", e)))?;

    let sig = repo.signature().or_else(|_| {
        git2::Signature::now("Uneven User", "user@uneven.local")
    }).map_err(|e| UnevenError::GitError(format!("Failed to build git signature: {}", e)))?;

    let parent_commit = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let parents: Vec<&git2::Commit> = parent_commit.iter().collect();

    if let Some(parent) = parent_commit.as_ref()
        && let Ok(parent_tree) = parent.tree()
        && parent_tree.id() == tree.id()
    {
        return Err(UnevenError::GitError(
            "No staged changes to commit.".to_string(),
        ));
    }

    let oid = repo
        .commit(Some("HEAD"), &sig, &sig, &clean_msg, &tree, &parents)
        .map_err(|e| UnevenError::GitError(format!("Commit failed: {}", e)))?;
    Ok(oid.to_string())
}

/// Returns the unified diff of a single file (staged + unstaged + untracked) against `HEAD`.
pub fn get_file_diff(repo_path: &str, rel_path: &str) -> Result<String, UnevenError> {
    let repo = open_repo(repo_path)?;
    let head_tree = repo.head().and_then(|h| h.peel_to_tree()).ok();

    let mut opts = DiffOptions::new();
    opts.pathspec(rel_path)
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true);

    let diff = repo
        .diff_tree_to_workdir_with_index(head_tree.as_ref(), Some(&mut opts))
        .map_err(|e| UnevenError::GitError(format!("Failed to compute diff: {}", e)))?;

    let mut patch = String::new();
    diff.print(git2::DiffFormat::Patch, |_delta, _hunk, line| {
        let origin = line.origin();
        if origin == '+' || origin == '-' || origin == ' ' {
            patch.push(origin);
        }
        if let Ok(text) = std::str::from_utf8(line.content()) {
            patch.push_str(text);
        }
        true
    })
    .map_err(|e| UnevenError::GitError(format!("Failed to format diff: {}", e)))?;

    if patch.trim().is_empty() {
        let workdir = repo.workdir().unwrap_or_else(|| Path::new(repo_path));
        let full_path = workdir.join(rel_path);
        if full_path.is_file()
            && let Ok(content) = std::fs::read_to_string(&full_path)
        {
            patch.push_str(&format!("--- /dev/null\n+++ b/{}\n", rel_path));
            for line in content.lines() {
                patch.push('+');
                patch.push_str(line);
                patch.push('\n');
            }
        }
    }

    if patch.trim().is_empty() {
        Ok(format!("(No textual diff available for {})", rel_path))
    } else {
        Ok(patch)
    }
}

/// Returns commit metadata and unified diff against its first parent (or empty tree).
pub fn get_commit_details(repo_path: &str, commit_id: &str) -> Result<String, UnevenError> {
    let repo = open_repo(repo_path)?;
    let oid = git2::Oid::from_str(commit_id.trim())
        .map_err(|e| UnevenError::GitError(format!("Invalid commit id: {}", e)))?;
    let commit = repo
        .find_commit(oid)
        .map_err(|e| UnevenError::GitError(format!("Commit not found: {}", e)))?;

    let commit_tree = commit
        .tree()
        .map_err(|e| UnevenError::GitError(format!("Failed to load commit tree: {}", e)))?;
    let parent_tree = commit.parent(0).ok().and_then(|p| p.tree().ok());

    let mut opts = DiffOptions::new();
    let diff = repo
        .diff_tree_to_tree(parent_tree.as_ref(), Some(&commit_tree), Some(&mut opts))
        .map_err(|e| UnevenError::GitError(format!("Failed to compute commit diff: {}", e)))?;

    let author_name = commit.author().name().unwrap_or("unknown").to_string();
    let author_email = commit.author().email().unwrap_or("").to_string();
    let msg = commit.message().unwrap_or("").trim().to_string();

    let mut out = format!(
        "Commit: {}\nAuthor: {} <{}>\n\n{}\n\n",
        commit.id(),
        author_name,
        author_email,
        msg
    );

    diff.print(git2::DiffFormat::Patch, |_delta, _hunk, line| {
        let origin = line.origin();
        if origin == '+' || origin == '-' || origin == ' ' {
            out.push(origin);
        }
        if let Ok(text) = std::str::from_utf8(line.content()) {
            out.push_str(text);
        }
        true
    })
    .map_err(|e| UnevenError::GitError(format!("Failed to format commit diff: {}", e)))?;

    Ok(out)
}
