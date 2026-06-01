use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let code_str = error.code.as_deref().unwrap_or("");
    let is_legacy = ["cbl", "cob", "asm", "s", "nasm"].contains(&ext.as_str()) || 
           code_str == "COBOL_ERR" || code_str == "ASM_ERR";

    if !is_legacy {
        return None;
    }

    if ext == "cbl" || ext == "cob" || code_str == "COBOL_ERR" {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "      * Ensure valid COBOL syntax and area margins".to_string(),
            confidence: 0.5,
            explanation: format!("COBOL: Syntax error near line {}", error.line),
            suggested_fix: "Check for missing periods (.), correct division/section headers, or invalid picture clauses".to_string(),
        });
    }

    if ["asm", "s", "nasm"].contains(&ext.as_str()) || code_str == "ASM_ERR" {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "; Define the label or variable".to_string(),
            confidence: 0.5,
            explanation: "Assembly: Undefined symbol or label".to_string(),
            suggested_fix: "Ensure the label or variable is defined in the data/bss section or imported correctly".to_string(),
        });
    }

    None
}
