use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if !["js", "ts"].contains(&ext.as_str()) {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_express_project = detector::has_npm_dependency(&proj_root, "express");

    let msg_lower = error.message.to_lowercase();
    let has_express_signature = error.message.contains("Cannot set headers after they are sent")
        || error.message.contains("HeadersAlreadySent")
        || error.message.contains("req, res, next")
        || msg_lower.contains("express");

    if !is_express_project && !has_express_signature {
        return None;
    }

    // 1. Headers already sent
    if error.message.contains("Cannot set headers") || error.message.contains("HeadersAlreadySent") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "return res.send(); // or return res.json(), return res.redirect()".to_string(),
            confidence: 0.85,
            explanation: "Express: Attempting to send headers/response after it has already been sent to the client.".to_string(),
            suggested_fix: "Ensure to \"return\" early after calling res.send(), res.json(), or res.redirect() to prevent subsequent executions.".to_string(),
        });
    }

    // 2. Incorrect signature for error handling middleware
    if error.message.contains("error middleware")
        || (error.message.contains("next") && error.message.contains("signature") && error.message.contains("middleware"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "(err, req, res, next) => {\n  // error handler body\n}".to_string(),
            confidence: 0.90,
            explanation: "Express: Error handling middleware must declare exactly 4 parameters (err, req, res, next) to be registered correctly.".to_string(),
            suggested_fix: "Update the function signature to contain all 4 parameters.".to_string(),
        });
    }

    None
}
