use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_READ_PROPS: Lazy<Regex> = Lazy::new(|| Regex::new(r"reading '(.+?)'").unwrap());
static RE_NOT_DEFINED: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?:name\s+)?['"]?(\w+)['"]?\s+is not defined"#).unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let code_str = error.code.as_deref().unwrap_or("");
    let is_js = ["js", "jsx", "mjs", "cjs"].contains(&ext.as_str()) || code_str == "JS_SYNTAX";

    if !is_js {
        return None;
    }

    // 1. Optional Chaining for Null/Undefined Property Access
    if error.message.contains("Cannot read properties of undefined") || error.message.contains("Cannot read properties of null") {
        let prop = RE_READ_PROPS.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("prop");
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Use optional chaining: object?.{}", prop),
            confidence: 0.85,
            explanation: format!("JavaScript: Cannot read property '{}' on null or undefined", prop),
            suggested_fix: format!("Add optional chaining (?.) or safety checks before accessing '{}'", prop),
        });
    }

    // 2. ReferenceError: Variable not defined
    if error.message.contains("is not defined") || code_str == "ReferenceError" {
        let var_name = RE_NOT_DEFINED.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("var");
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Ensure {} is imported or declared", var_name),
            confidence: 0.3,
            explanation: format!("JavaScript: Variable '{}' is not defined", var_name),
            suggested_fix: format!("Check if '{}' is declared, imported, or misspelled", var_name),
        });
    }

    // 3. Generic Syntax Error
    if error.message.contains("SyntaxError") || error.message.contains("Unexpected token") || code_str == "SyntaxError" {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Fix syntax near line {}", error.line),
            confidence: 0.3,
            explanation: format!("JavaScript: Syntax error — {}", error.message),
            suggested_fix: format!("Check for unmatched parenthesis, brackets, or invalid syntax near line {}", error.line),
        });
    }

    None
}
