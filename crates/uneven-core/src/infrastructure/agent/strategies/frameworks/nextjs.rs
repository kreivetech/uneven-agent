use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if !["js", "jsx", "ts", "tsx"].contains(&ext.as_str()) {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_next_project = detector::has_npm_dependency(&proj_root, "next");

    let has_next_signature = error.message.contains("Next.js")
        || error.message.contains("next/router")
        || error.message.contains("next/navigation")
        || (error.message.contains("useState") && error.message.contains("Server Component"))
        || (error.message.contains("useState") && error.message.contains("Client Component"))
        || (error.message.contains("params") && error.message.contains("Promise"));

    if !is_next_project && !has_next_signature {
        return None;
    }

    // 1. React Hook used in Server Component (requires "use client")
    if (error.message.contains("useState") || error.message.contains("useEffect") || error.message.contains("useContext"))
        && (error.message.contains("Server Component")
            || error.message.contains("only works in a Client Component")
            || error.message.contains("client-only"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "\"use client\";\n\n".to_string(),
            confidence: 0.95,
            explanation: "Next.js: React hooks can only be used in Client Components. Add the \"use client\" directive.".to_string(),
            suggested_fix: "Add the \"use client\" directive at the very top of the file".to_string(),
        });
    }

    // 2. Next.js 15: Page params or searchParams must be awaited (TS/JS error)
    if error.message.contains("params")
        && (error.message.contains("should be awaited")
            || error.message.contains("property does not exist on type Promise")
            || error.message.contains("Promise"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "// Example:\nasync function Page({ params }: { params: Promise<any> }) {\n  const resolvedParams = await params;\n}".to_string(),
            confidence: 0.4,
            explanation: "Next.js 15: Page route parameters (params or searchParams) are now Promises and must be awaited.".to_string(),
            suggested_fix: "Make the page/layout function async and await params before destructuring or reading properties".to_string(),
        });
    }

    None
}
