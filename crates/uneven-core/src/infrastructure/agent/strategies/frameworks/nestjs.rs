use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if !["js", "ts"].contains(&ext.as_str()) {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_nest_project = detector::has_npm_dependency(&proj_root, "@nestjs/core")
        || detector::has_npm_dependency(&proj_root, "@nestjs/common");

    let has_nest_signature = error.message.contains("Nest cannot resolve dependency")
        || error.message.contains("Circular dependency")
        || error.message.contains("NestJS")
        || error.message.contains("Injectable")
        || error.message.contains("Nest");

    if !is_nest_project && !has_nest_signature {
        return None;
    }

    // 1. Circular dependency
    if error.message.contains("Circular dependency")
        || (error.message.contains("Nest cannot resolve dependency") && error.message.to_lowercase().contains("circular"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "// Example:\n// @Inject(forwardRef(() => MyService)) private readonly myService: MyService".to_string(),
            confidence: 0.85,
            explanation: "NestJS: Circular dependency detected in the injection tree.".to_string(),
            suggested_fix: "Use forwardRef() in module imports or constructor injections (@Inject(forwardRef(() => Service)))".to_string(),
        });
    }

    // 2. Missing @Injectable()
    if error.message.contains("is not a valid provider")
        || error.message.contains("must be decorated with @Injectable()")
        || error.message.contains("Injectable")
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "@Injectable()\n".to_string(),
            confidence: 0.85,
            explanation: "NestJS: Provider class is not decorated with @Injectable().".to_string(),
            suggested_fix: "Add the @Injectable() decorator from \"@nestjs/common\" above the class definition".to_string(),
        });
    }

    None
}
