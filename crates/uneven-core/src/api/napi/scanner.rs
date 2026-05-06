use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::infrastructure::knowledge::scanner::ProjectScanner;
use crate::domain::PROJECT_ROOT;
use super::error_utils::to_napi_error;

#[napi(object)]
pub struct ScanResult {
    pub map: String,
    pub files: Vec<String>,
}

#[napi]
pub async fn scan_project(dirs: Vec<String>, max_files: u32) -> Result<ScanResult> {
    let root = PROJECT_ROOT.get()
        .ok_or_else(|| to_napi_error("PROJECT_ROOT not initialized", "[UE-01000002]"))?;
    
    let scanner = ProjectScanner::new(root);
    let files = scanner.scan(dirs.clone())
        .map_err(|e| to_napi_error(e, "[UE-07000003]"))?;
    
    let map = scanner.generate_map(dirs, max_files as usize)
        .map_err(|e| to_napi_error(e, "[UE-07000003]"))?;
    
    Ok(ScanResult { map, files })
}
