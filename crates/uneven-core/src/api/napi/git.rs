use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::infrastructure::git;

#[napi(object)]
pub struct NapiGitCommit {
    pub id: String,
    pub author: String,
    pub message: String,
    pub time: i64,
}

#[napi(object)]
pub struct NapiGitDiff {
    pub files: Vec<String>,
    pub patch: String,
}

#[napi]
pub async fn git_get_history(repo_path: String, limit: u32) -> Result<Vec<NapiGitCommit>> {
    let commits = git::get_history(&repo_path, limit as usize)
        .map_err(|e| Error::new(Status::GenericFailure, format!("Git history failed: {}", e)))?;
    
    Ok(commits.into_iter().map(|c| NapiGitCommit {
        id: c.id,
        author: c.author,
        message: c.message,
        time: c.time,
    }).collect())
}

#[napi]
pub async fn git_get_staged_diff(repo_path: String) -> Result<NapiGitDiff> {
    let diff = git::get_staged_diff(&repo_path)
        .map_err(|e| Error::new(Status::GenericFailure, format!("Git diff failed: {}", e)))?;
    
    Ok(NapiGitDiff {
        files: diff.files,
        patch: diff.patch,
    })
}

#[napi]
pub async fn git_get_status(repo_path: String) -> Result<Vec<String>> {
    let files = git::get_status(&repo_path)
        .map_err(|e| Error::new(Status::GenericFailure, format!("Git status failed: {}", e)))?;
    
    Ok(files)
}
