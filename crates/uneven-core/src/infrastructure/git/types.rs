use serde::{Deserialize, Serialize};

/// Metadata for a local or remote Git branch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub is_current: bool,
    pub is_remote: bool,
    pub remote_name: Option<String>,
    pub target_oid: String,
    pub upstream: Option<String>,
    pub ahead: usize,
    pub behind: usize,
}

/// Commit node for rendering a deterministic Git history tree/graph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitNode {
    pub id: String,
    pub short_id: String,
    pub author: String,
    pub message: String,
    pub time: i64,
    pub parent_ids: Vec<String>,
    pub refs: Vec<String>,
}

/// Working-tree or staged file status entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileStatus {
    pub path: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
    pub status_label: String,
}

/// Configured Git remote metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRemoteInfo {
    pub name: String,
    pub url: String,
    pub is_github: bool,
}

/// Consolidated repository snapshot consumed by UI and CLI views.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoSnapshot {
    pub current_branch: String,
    pub is_detached: bool,
    pub branches: Vec<GitBranchInfo>,
    pub commits: Vec<GitCommitNode>,
    pub changes: Vec<GitFileStatus>,
    pub remotes: Vec<GitRemoteInfo>,
}
