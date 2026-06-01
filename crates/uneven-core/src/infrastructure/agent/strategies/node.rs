use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let code_str = error.code.as_deref().unwrap_or("");
    let is_node = ["TypeError", "ReferenceError", "SyntaxError", "Error"].contains(&code_str) && 
           (ext == "js" || ext == "cjs" || ext == "mjs");

    if !is_node {
        return None;
    }

    match code_str {
        "TypeError" => {
            if error.message.contains("is not a function") {
                return Some(FixSuggestion {
                    file: error.file.clone(),
                    line: error.line,
                    before: "".to_string(),
                    after: "// Verify typeof object === 'function' before calling".to_string(),
                    confidence: 0.65,
                    explanation: format!("Node.js: Type error — {}", error.message),
                    suggested_fix: "Check if the variable is correctly initialized and is actually a function".to_string(),
                });
            }
            if error.message.contains("Cannot read properties of undefined") || error.message.contains("Cannot read properties of null") {
                return Some(FixSuggestion {
                    file: error.file.clone(),
                    line: error.line,
                    before: "".to_string(),
                    after: "// Use optional chaining: obj?.property".to_string(),
                    confidence: 0.85,
                    explanation: "Node.js: Cannot read property on null or undefined".to_string(),
                    suggested_fix: "Add optional chaining (?.) or an explicit null check before accessing the property".to_string(),
                });
            }
        }
        "ReferenceError" => {
            return Some(FixSuggestion {
                file: error.file.clone(),
                line: error.line,
                before: "".to_string(),
                after: "// Ensure variable is imported or defined".to_string(),
                confidence: 0.75,
                explanation: format!("Node.js: Reference error — {}", error.message),
                suggested_fix: "Ensure the variable is declared and in scope before it is accessed, or check for typos".to_string(),
            });
        }
        "SyntaxError" => {
            return Some(FixSuggestion {
                file: error.file.clone(),
                line: error.line,
                before: "".to_string(),
                after: format!("// Review syntax near line {}", error.line),
                confidence: 0.3,
                explanation: format!("Node.js: Syntax error — {}", error.message),
                suggested_fix: format!("Check for missing brackets, quotes, or invalid syntax near line {}", error.line),
            });
        }
        _ => {}
    }

    None
}
