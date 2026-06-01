use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "rs" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_actix_project = detector::has_cargo_dependency(&proj_root, "actix-web");

    let msg_lower = error.message.to_lowercase();
    let has_actix_signature = error.message.contains("Responder")
        || error.message.contains("web::Path")
        || error.message.contains("web::Json")
        || msg_lower.contains("actix");

    if !is_actix_project && !has_actix_signature {
        return None;
    }

    // 1. Responder Trait Bounds not satisfied
    if error.message.contains("Responder")
        && (error.message.contains("not implemented") || error.message.contains("not satisfied"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "impl Responder {\n  HttpResponse::Ok().json(result)\n}".to_string(),
            confidence: 0.80,
            explanation: "Actix-web: Handler function must return a type implementing the Responder trait.".to_string(),
            suggested_fix: "Wrap the return value in web::Json(data), return HttpResponse, or return impl Responder".to_string(),
        });
    }

    // 2. Extractor signature mismatches
    if error.message.contains("Extractor")
        || (error.message.contains("Path") && error.message.contains("extractor"))
        || (error.message.contains("Json") && error.message.contains("extractor"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "web::Path(param)".to_string(),
            confidence: 0.80,
            explanation: "Actix-web: Route path/body arguments must be wrapped in matching web::Path<T> or web::Json<T> extractors.".to_string(),
            suggested_fix: "Wrap the parameter type with web::Path or web::Json in the route handler signature.".to_string(),
        });
    }

    None
}
