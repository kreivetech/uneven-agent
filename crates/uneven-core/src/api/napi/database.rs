use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::sync::Arc;
use tokio::sync::RwLock;
use std::sync::OnceLock;
use crate::infrastructure::knowledge::database_loader::DatabaseAnalyst;

static ANALYST: OnceLock<Arc<RwLock<DatabaseAnalyst>>> = OnceLock::new();

fn get_analyst() -> Arc<RwLock<DatabaseAnalyst>> {
    ANALYST.get_or_init(|| Arc::new(RwLock::new(DatabaseAnalyst::new()))).clone()
}

#[napi]
pub async fn db_connect(url: String) -> Result<String> {
    let analyst = get_analyst();
    let mut analyst = analyst.write().await;
    analyst.connect(&url).await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Database connect failed: {}", e)))?;
    Ok("Connected successfully".to_string())
}

#[napi]
pub async fn db_list_tables() -> Result<Vec<String>> {
    let analyst = get_analyst();
    let analyst = analyst.read().await;
    analyst.list_tables().await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Failed to list tables: {}", e)))
}
