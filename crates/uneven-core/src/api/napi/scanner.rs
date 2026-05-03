use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::infrastructure::knowledge::scanner::ProjectScanner;
use crate::infrastructure::PROJECT_ROOT;

#[napi(object)]
pub struct ScanResult {
    pub map: String,
    pub files: Vec<String>,
}

#[napi]
pub async fn scan_project(dirs: Vec<String>, max_files: u32) -> Result<ScanResult> {
    let root = PROJECT_ROOT.get()
        .ok_or_else(|| Error::new(Status::GenericFailure, "PROJECT_ROOT not initialized"))?;
    
    let scanner = ProjectScanner::new(root);
    let files = scanner.scan(dirs.clone())
        .map_err(|e| Error::new(Status::GenericFailure, e.to_string()))?;
    
    let map = scanner.generate_map(dirs, max_files as usize)
        .map_err(|e| Error::new(Status::GenericFailure, e.to_string()))?;
    
    Ok(ScanResult { map, files })
}
