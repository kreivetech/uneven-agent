use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_RUST_CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^E\d{4}$").unwrap());
static RE_CANNOT_FIND: Lazy<Regex> = Lazy::new(|| Regex::new(r"cannot find value `(.+?)` in this scope").unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let code_str = error.code.as_deref().unwrap_or("");
    let is_rust = RE_RUST_CODE.is_match(code_str) || ext == "rs";

    if !is_rust {
        return None;
    }

    // 1. Undefined value (E0425)
    if code_str == "E0425" || error.message.contains("E0425") {
        if let Some(caps) = RE_CANNOT_FIND.captures(&error.message) {
            let var_name = caps.get(1).map(|m| m.as_str()).unwrap_or("var");
            return Some(FixSuggestion {
                file: error.file.clone(),
                line: error.line,
                before: "".to_string(),
                after: format!("let {} = ...;", var_name),
                confidence: 0.4,
                explanation: format!("Rust: Variable '{}' is not defined", var_name),
                suggested_fix: "Define variable or import it from another module".to_string(),
            });
        }
    }

    // 2. Missing Trait (E0277)
    if code_str == "E0277" || error.message.contains("E0277") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "// Add trait impl or type conversion".to_string(),
            confidence: 0.3,
            explanation: "Rust: Type does not implement required trait".to_string(),
            suggested_fix: "Add trait implementation or convert type".to_string(),
        });
    }

    None
}
