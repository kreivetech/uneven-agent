use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_PROP_MISSING: Lazy<Regex> = Lazy::new(|| Regex::new(r"Property '(.+?)' does not exist").unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    if !error.file.ends_with(".ts") && !error.file.ends_with(".tsx") {
        return None;
    }

    // 1. Missing Property (TS2339)
    if error.message.contains("TS2339") {
        if let Some(caps) = RE_PROP_MISSING.captures(&error.message) {
            let prop = caps.get(1).map(|m| m.as_str()).unwrap_or("property");
            return Some(FixSuggestion {
                file: error.file.clone(),
                line: error.line,
                before: "".to_string(), // Context would be filled by the orchestrator
                after: format!("// Add {} property or use type assertion", prop),
                confidence: 0.3,
                explanation: format!("TypeScript: Property '{}' is not defined on this type", prop),
                suggested_fix: "Add property to interface or check type definition".to_string(),
            });
        }
    }

    // 2. Missing Brace (TS1005)
    if error.message.contains("TS1005") && error.message.contains("'}' expected") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "  }\n".to_string(),
            confidence: 0.8,
            explanation: "TypeScript: Missing closing brace".to_string(),
            suggested_fix: format!("Add closing brace }} before line {}", error.line),
        });
    }

    None
}
