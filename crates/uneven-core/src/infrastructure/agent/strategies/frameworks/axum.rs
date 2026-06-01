use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "rs" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_rust_project = proj_root.join("Cargo.toml").exists();

    let has_axum_signature = error.message.contains("axum")
        || error.message.contains("Extractor")
        || error.message.contains("FromRequest")
        || error.message.contains("Handler");

    if !is_rust_project && !has_axum_signature {
        return None;
    }

    // 1. Axum Extractor Order Constraint
    if error.message.contains("cannot be used after")
        || (error.message.contains("axum") && error.message.contains("extractor") && error.message.contains("order"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "// Example:\n// async fn handler(\n//     State(state): State<AppState>,\n//     Json(payload): Json<MyPayload>,\n// ) -> impl IntoResponse {}".to_string(),
            confidence: 0.85,
            explanation: "Rust/Axum: State or request extractors are declared in the incorrect order. Extractor consuming the request body must be last.".to_string(),
            suggested_fix: "Reorder function arguments so that the State extractor or paths/queries come before JSON/Form body extractors".to_string(),
        });
    }

    // 2. Missing Send/Sync Bounds
    if error.message.contains("the trait bound")
        && (error.message.contains("Send") || error.message.contains("Sync"))
        && error.message.contains("axum")
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "// Example:\n// {\n//     let _guard = mutex.lock().unwrap();\n// }\n// do_async_work().await; // drop guard before await".to_string(),
            confidence: 0.4,
            explanation: "Rust/Axum: Route handler future is not Thread Safe (missing Send/Sync trait bounds), likely due to holding a non-Send type like MutexGuard across an await point.".to_string(),
            suggested_fix: "Ensure all variables held across await points are Thread Safe, or drop non-Send guards explicitly before calling await".to_string(),
        });
    }

    None
}
