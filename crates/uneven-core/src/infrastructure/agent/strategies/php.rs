use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_PHP_FN: Lazy<Regex> = Lazy::new(|| Regex::new(r"Call to undefined function (.+?)\(").unwrap());
static RE_PHP_CLASS: Lazy<Regex> = Lazy::new(|| Regex::new(r"Class '.+?' not found|Class '(.+?)' not found").unwrap());
static RE_PHP_VAR: Lazy<Regex> = Lazy::new(|| Regex::new(r"Undefined variable:?\s*\$?(\w+)").unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let code_str = error.code.as_deref().unwrap_or("");
    let is_php = code_str.starts_with("PHP") || ext == "php";

    if !is_php {
        return None;
    }

    if code_str == "PHP_UNDEF_FUNC" || error.message.contains("Call to undefined function") {
        let fn_name = RE_PHP_FN.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("unknown");
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Define: function {}() {{ ... }}", fn_name),
            confidence: 0.6,
            explanation: format!("PHP: Function '{}' is not defined", fn_name),
            suggested_fix: "Define the function, install the extension, or check the function name spelling".to_string(),
        });
    }

    if code_str == "PHP_UNDEF_CLASS" || error.message.contains("Class not found") || error.message.contains("not found") {
        let class_name = RE_PHP_CLASS.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("ClassName");
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Add: use Namespace\\{};", class_name),
            confidence: 0.65,
            explanation: "PHP: Class not found — missing autoload or use statement".to_string(),
            suggested_fix: "Add use statement or ensure autoloader covers the class".to_string(),
        });
    }

    if code_str == "PHP_SYNTAX" || error.message.contains("Parse error") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Review syntax near line {}", error.line),
            confidence: 0.7,
            explanation: format!("PHP: Parse error — {}", error.message),
            suggested_fix: format!("Check for missing semicolons, mismatched braces, or unclosed strings near line {}", error.line),
        });
    }

    if code_str == "PHP_UNDEF_VAR" || error.message.contains("Undefined variable") {
        let var_name = RE_PHP_VAR.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("x");
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Add: ${} = null; before first use", var_name),
            confidence: 0.85,
            explanation: format!("PHP: Variable ${} is used before being defined", var_name),
            suggested_fix: "Initialize the variable before use, or check for typos in variable name".to_string(),
        });
    }

    if code_str == "PHP_FATAL" || error.message.contains("Fatal error") {
        let length = std::cmp::min(60, error.message.len());
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("// Fix the underlying cause: {}", &error.message[..length]),
            confidence: 0.3,
            explanation: format!("PHP: Fatal error — {}", error.message),
            suggested_fix: "Inspect the error message and resolve the root cause".to_string(),
        });
    }

    None
}
