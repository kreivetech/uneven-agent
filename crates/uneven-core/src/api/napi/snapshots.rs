use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::infrastructure::snapshots::{SnapshotManager, Snapshot};
use crate::domain::PROJECT_ROOT;
use super::error_utils::to_napi_error;

#[napi(object)]
pub struct NapiSnapshot {
    pub id: String,
    pub created_at: String,
    pub original_path: String,
    pub backup_path: String,
    pub reason: String,
    pub size: i64,
    pub checksum: String,
}

impl From<Snapshot> for NapiSnapshot {
    fn from(s: Snapshot) -> Self {
        Self {
            id: s.id,
            created_at: s.created_at.to_rfc3339(),
            original_path: s.original_path,
            backup_path: s.backup_path,
            reason: s.reason,
            size: s.size as i64,
            checksum: s.checksum,
        }
    }
}

#[napi]
pub async fn snapshot_take(file_path: String, reason: String) -> Result<NapiSnapshot> {
    let root = PROJECT_ROOT.get()
        .ok_or_else(|| to_napi_error("PROJECT_ROOT not initialized", "[UE-01000002]"))?;
    
    let manager = SnapshotManager::new(root)
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))?;
    
    let s = manager.take(&file_path, &reason)
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))?;
    
    Ok(s.into())
}

#[napi]
pub async fn snapshot_restore(snapshot_id: String) -> Result<NapiSnapshot> {
    let root = PROJECT_ROOT.get()
        .ok_or_else(|| to_napi_error("PROJECT_ROOT not initialized", "[UE-01000002]"))?;
    
    let manager = SnapshotManager::new(root)
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))?;
    
    let s = manager.restore(&snapshot_id)
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))?;
    
    Ok(s.into())
}

#[napi]
pub async fn snapshot_list() -> Result<Vec<NapiSnapshot>> {
    let root = PROJECT_ROOT.get()
        .ok_or_else(|| to_napi_error("PROJECT_ROOT not initialized", "[UE-01000002]"))?;
    
    let manager = SnapshotManager::new(root)
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))?;
    
    let list = manager.list()
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))?;
    
    Ok(list.into_iter().map(Into::into).collect())
}

#[napi]
pub async fn snapshot_delete(snapshot_id: String) -> Result<()> {
    let root = PROJECT_ROOT.get()
        .ok_or_else(|| to_napi_error("PROJECT_ROOT not initialized", "[UE-01000002]"))?;
    
    let manager = SnapshotManager::new(root)
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))?;
    
    manager.delete(&snapshot_id)
        .map_err(|e| to_napi_error(e, "[UE-03000001]"))
}
