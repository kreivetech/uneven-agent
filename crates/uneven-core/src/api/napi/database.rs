use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::sync::Arc;
use tokio::sync::RwLock;
use std::sync::OnceLock;
use crate::infrastructure::knowledge::database_loader::DatabaseAnalyst;

static ANALYST: OnceLock<Arc<RwLock<DatabaseAnalyst>>> = OnceLock::new();

async fn get_analyst() -> Result<Arc<RwLock<DatabaseAnalyst>>> {
    if let Some(analyst) = ANALYST.get() {
        return Ok(analyst.clone());
    }
    
    let engine = super::ENGINE.get().ok_or_else(|| Error::new(Status::GenericFailure, "Engine not initialized"))?;
    let config = engine.get_config().await;
    
    let security = Arc::new(crate::infrastructure::security::SecurityContext::new(
        config.security.blocked_columns.clone(),
        config.security.blocked_tables.clone(),
    ));
    
    let analyst = Arc::new(RwLock::new(DatabaseAnalyst::new(security)));
    let _ = ANALYST.set(analyst.clone());
    Ok(analyst)
}

#[napi]
pub async fn db_connect(url: String) -> Result<String> {
    let analyst = get_analyst().await?;
    let mut analyst = analyst.write().await;
    analyst.connect(&url).await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Database connect failed: {}", e)))?;
    Ok("Connected successfully".to_string())
}

#[napi]
pub async fn db_list_tables() -> Result<Vec<String>> {
    let analyst = get_analyst().await?;
    let analyst = analyst.read().await;
    analyst.list_tables().await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Failed to list tables: {}", e)))
}

#[napi]
pub async fn db_introspect() -> Result<Vec<super::types::NapiTableSchema>> {
    let analyst = get_analyst().await?;
    let analyst = analyst.read().await;
    let schema = analyst.introspect().await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Introspection failed: {}", e)))?;
    
    Ok(schema.into_iter().map(|s| {
        super::types::NapiTableSchema {
            name: s.name,
            columns: s.columns.into_iter().map(|c| {
                super::types::NapiColumnInfo {
                    name: c.name,
                    r#type: c.r#type,
                    nullable: c.nullable,
                }
            }).collect(),
            row_count: s.row_count,
            samples_json: s.samples.map(|v| serde_json::to_string(&v).unwrap_or_default()),
        }
    }).collect())
}

#[napi]
pub async fn db_execute_query(sql: String) -> Result<String> {
    let analyst = get_analyst().await?;
    let analyst = analyst.read().await;
    let results = analyst.execute_query(&sql).await
        .map_err(|e| Error::new(Status::GenericFailure, format!("Query failed: {}", e)))?;
    
    serde_json::to_string(&results)
        .map_err(|e| Error::new(Status::GenericFailure, format!("Serialization failed: {}", e)))
}

#[napi]
pub async fn db_export_results(
    results_json: String,
    output_dir: String,
    format: String, // "html", "excel", "exe"
    title: Option<String>,
) -> Result<String> {
    use crate::infrastructure::reporting;
    
    let results: Vec<serde_json::Value> = serde_json::from_str(&results_json)
        .map_err(|e| Error::new(Status::InvalidArg, format!("Invalid JSON results: {}", e)))?;
    
    if results.is_empty() {
        return Err(Error::new(Status::InvalidArg, "No results to export".to_string()));
    }

    let out_path = std::path::Path::new(&output_dir);
    if !out_path.exists() {
        std::fs::create_dir_all(out_path).map_err(|e| Error::new(Status::GenericFailure, e.to_string()))?;
    }

    let report_title = title.unwrap_or_else(|| "Database Analysis Report".to_string());

    match format.as_str() {
        "html" => {
            let html = reporting::generate_html_report(&report_title, "<h1>Database Results</h1>");
            let file_path = out_path.join("results.html");
            std::fs::write(&file_path, html).map_err(|e| Error::new(Status::GenericFailure, e.to_string()))?;
            Ok(file_path.to_string_lossy().to_string())
        }
        "excel" => {
            let mut report = reporting::ExcelReport::new();
            // Infer columns from first row
            let columns: Vec<String> = if let Some(serde_json::Value::Object(map)) = results.get(0) {
                map.keys().cloned().collect()
            } else {
                return Err(Error::new(Status::InvalidArg, "Cannot infer columns from results".to_string()));
            };
            
            report.add_sheet("Query Results", &columns, &results)
                .map_err(|e| Error::new(Status::GenericFailure, e.to_string()))?;
            let file_path = out_path.join("results.xlsx");
            report.save(&file_path).map_err(|e| Error::new(Status::GenericFailure, e.to_string()))?;
            Ok(file_path.to_string_lossy().to_string())
        }
        "exe" => {
            let html = reporting::generate_html_report(&report_title, "<h1>Database Results</h1>");
            let file_path = out_path.join("results.exe");
            reporting::package_to_exe(&html, &report_title, &file_path)
                .map_err(|e| Error::new(Status::GenericFailure, e.to_string()))?;
            Ok(file_path.to_string_lossy().to_string())
        }
        _ => Err(Error::new(Status::InvalidArg, "Unsupported format".to_string())),
    }
}
