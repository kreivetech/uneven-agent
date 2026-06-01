use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_PARAM: Lazy<Regex> = Lazy::new(|| Regex::new(r#"parameter\s+['"]?(\w+)['"]?\s+"#).unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "py" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_fastapi_project = detector::has_python_dependency(&proj_root, "fastapi");

    let has_fastapi_signature = error.message.contains("fastapi")
        || error.message.contains("Pydantic")
        || error.message.contains("ValidationError")
        || error.message.contains("Path parameter");

    if !is_fastapi_project && !has_fastapi_signature {
        return None;
    }

    // 1. Path parameter mismatch
    if error.message.contains("Path parameter")
        && (error.message.contains("not defined") || error.message.contains("missing"))
    {
        let param_name = RE_PARAM.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("param");

        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("# Add {} argument to route handler function signature\n", param_name),
            confidence: 0.85,
            explanation: format!("FastAPI: Route parameter '{}' defined in route decorator is missing from the function signature.", param_name),
            suggested_fix: format!("Add '{}' to your route handler function arguments", param_name),
        });
    }

    // 2. Missing async/await in path operation calling async code
    if error.message.contains("coroutine")
        && (error.message.contains("was never awaited") || error.message.contains("await"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "await ".to_string(),
            confidence: 0.4,
            explanation: "FastAPI: A coroutine was never awaited inside the route handler.".to_string(),
            suggested_fix: "Ensure you await the coroutine function or mark the route function as async def".to_string(),
        });
    }

    None
}
