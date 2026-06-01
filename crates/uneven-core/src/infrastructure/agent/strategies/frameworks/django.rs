use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;
use regex::Regex;
use once_cell::sync::Lazy;

static RE_ROUTE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"Reverse for\s+['"]?([\w\-:]+)['"]?\s+"#).unwrap());

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "py" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_django_project = detector::has_python_dependency(&proj_root, "django");

    let msg_lower = error.message.to_lowercase();
    let has_django_signature = error.message.contains("NoReverseMatch")
        || error.message.contains("Reverse for")
        || msg_lower.contains("csrf")
        || msg_lower.contains("django");

    if !is_django_project && !has_django_signature {
        return None;
    }

    // 1. Reverse matching pattern missing / incorrect argument count
    if error.message.contains("NoReverseMatch") || error.message.contains("Reverse for") {
        let route_name = RE_ROUTE.captures(&error.message)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("url_name");

        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: format!("reverse('{}', args=[id])", route_name),
            confidence: 0.80,
            explanation: format!("Django: Reverse URL matching failed for route '{}'.", route_name),
            suggested_fix: "Check path name inside your urls.py and confirm the URL parameters are passed correctly.".to_string(),
        });
    }

    // 2. CSRF token missing / decorator issue
    if msg_lower.contains("csrf") {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "@csrf_exempt".to_string(),
            confidence: 0.85,
            explanation: "Django: CSRF verification failed or CSRF token is missing in the request.".to_string(),
            suggested_fix: "Add the @csrf_exempt decorator (for API views) or ensure {% csrf_token %} is placed inside HTML forms.".to_string(),
        });
    }

    None
}
