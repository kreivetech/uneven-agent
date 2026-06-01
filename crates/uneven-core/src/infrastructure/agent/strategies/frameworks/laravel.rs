use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_FIELD: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)Add\s+\[?([\w_]+)\]?\s+to"#).unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "php" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_laravel_project = proj_root.join("artisan").exists() || proj_root.join("composer.json").exists();

    let has_laravel_signature = error.message.contains("Laravel")
        || error.message.contains("MassAssignmentException")
        || error.message.contains("fillable")
        || error.message.contains("CSRF");

    if !is_laravel_project && !has_laravel_signature {
        return None;
    }

    // 1. Mass Assignment Protection
    if error.message.contains("MassAssignmentException")
        || (error.message.contains("Add") && error.message.contains("fillable") && error.message.contains("mass assignment"))
    {
        let field_name = RE_FIELD.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("field_name");

        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// In your Model class:\nprotected $fillable = [\n    '{}',\n];", field_name),
            confidence: 0.9,
            explanation: format!("Laravel: Mass assignment protection blocks inserting '{}' directly into the model database entry.", field_name),
            suggested_fix: format!("Add '{}' to the $fillable array (or specify $guarded) in your Model class", field_name),
        });
    }

    // 2. CSRF Token Mismatch
    if error.message.contains("TokenMismatchException") || error.message.contains("CSRF token mismatch") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "<form method=\"POST\" action=\"...\">\n    @csrf\n    ...".to_string(),
            confidence: 0.85,
            explanation: "Laravel: State-changing HTTP request (POST, PUT, DELETE) failed due to missing or invalid CSRF token.".to_string(),
            suggested_fix: "Add the @csrf directive inside your blade form, or pass the X-CSRF-TOKEN header in AJAX requests".to_string(),
        });
    }

    None
}
