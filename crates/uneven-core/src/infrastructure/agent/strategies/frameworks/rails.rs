use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_PARAM_1: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)missing\s+or\s+the\s+value\s+is\s+empty:\s+(\w+)"#).unwrap());
static RE_PARAM_2: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)key\s+not\s+found:\s+["':]?(\w+)"#).unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "rb" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_rails_project = proj_root.join("Gemfile").exists() || proj_root.join("config").join("application.rb").exists();

    let has_rails_signature = error.message.contains("Rails")
        || error.message.contains("ActionController")
        || error.message.contains("ActiveRecord")
        || error.message.contains("ParameterMissing");

    if !is_rails_project && !has_rails_signature {
        return None;
    }

    // 1. ParameterMissing (Strong Parameters)
    if error.message.contains("ParameterMissing")
        || (error.message.contains("param is missing or the value is empty") && error.message.contains("ActionController"))
    {
        let param_name = RE_PARAM_1.captures(&error.message)
            .or_else(|| RE_PARAM_2.captures(&error.message))
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("model_name");

        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("# Controller Example:\n# params.require(:{}).permit(:field1, :field2)", param_name),
            confidence: 0.85,
            explanation: format!("Ruby on Rails: Strong Parameters check failed because the expected root payload key '{}' is missing.", param_name),
            suggested_fix: format!("Ensure your request payload wraps the input under a '{}' JSON key, or modify controller to permit flat parameters", param_name),
        });
    }

    // 2. ActiveRecord::RecordNotFound
    if error.message.contains("RecordNotFound") || error.message.contains("Couldn't find") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "# Example:\n# @user = User.find_by(id: params[:id])".to_string(),
            confidence: 0.4,
            explanation: "Ruby on Rails: Querying database with find() failed to locate the record, raising a 404 exception.".to_string(),
            suggested_fix: "Use find_by() which returns nil instead of throwing an exception, or rescue RecordNotFound in controller".to_string(),
        });
    }

    None
}
