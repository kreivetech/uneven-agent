use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_PYTHON_NAME: Lazy<Regex> = Lazy::new(|| Regex::new(r#"name ['"](\w+)['"] is not defined"#).unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let code_str = error.code.as_deref().unwrap_or("");
    let is_python = ["SyntaxError", "IndentationError", "NameError", "TypeError", "ImportError"].contains(&code_str) 
        || ext == "py";

    if !is_python {
        return None;
    }

    if code_str == "SyntaxError" || error.message.contains("SyntaxError") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("# Review syntax near line {}", error.line),
            confidence: 0.7,
            explanation: format!("Python: Syntax error — {}", error.message),
            suggested_fix: format!("Check for missing colons, mismatched brackets, or indentation issues near line {}", error.line),
        });
    }

    if code_str == "IndentationError" || error.message.contains("IndentationError") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "    # Use 4 spaces for this block".to_string(),
            confidence: 0.85,
            explanation: "Python: Indentation error — mismatched whitespace".to_string(),
            suggested_fix: "Ensure consistent use of 4 spaces for indentation".to_string(),
        });
    }

    if code_str == "NameError" || error.message.contains("NameError") || error.message.contains("is not defined") {
        let var_name = RE_PYTHON_NAME.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("x");
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("{} = None", var_name),
            confidence: 0.6,
            explanation: format!("Python: Variable '{}' is not defined", var_name),
            suggested_fix: "Initialize the variable or check for typos".to_string(),
        });
    }

    None
}
