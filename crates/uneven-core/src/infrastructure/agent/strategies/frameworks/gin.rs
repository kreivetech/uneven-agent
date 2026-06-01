use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;
use crate::infrastructure::agent::strategies::detector;

pub fn suggest(error: &ErrorEvent) -> Option<FixSuggestion> {
    let ext = std::path::Path::new(&error.file)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if ext != "go" {
        return None;
    }

    let proj_root = detector::find_project_root(&error.file);
    let is_go_project = proj_root.join("go.mod").exists();

    let has_gin_signature = error.message.contains("gin")
        || error.message.contains("ShouldBindJSON")
        || error.message.contains("BindJSON")
        || error.message.contains("gin.Context");

    if !is_go_project && !has_gin_signature {
        return None;
    }

    // 1. JSON Binding Pointer Mismatch (ShouldBindJSON requires pointer)
    if (error.message.contains("ShouldBindJSON") || error.message.contains("BindJSON"))
        && (error.message.contains("pointer") || error.message.contains("non-pointer") || error.message.contains("invalid argument"))
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "// Example:\n// var req MyRequestStruct\n// if err := c.ShouldBindJSON(&req); err != nil { }".to_string(),
            confidence: 0.85,
            explanation: "Go/Gin: JSON binding function (ShouldBindJSON/BindJSON) requires a pointer to write the parsed request body.".to_string(),
            suggested_fix: "Prepend an ampersand (&) to the struct argument in ShouldBindJSON to pass it by reference".to_string(),
        });
    }

    // 2. Missing Context Parameter in Route Handler Signature
    if error.message.contains("cannot use")
        && error.message.contains("type func")
        && error.message.contains("as type gin.HandlerFunc")
    {
        return Some(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: "".to_string(),
            after: "// Example:\n// func MyHandler(c *gin.Context) {\n// }".to_string(),
            confidence: 0.85,
            explanation: "Go/Gin: Route handler function signature does not match gin.HandlerFunc.".to_string(),
            suggested_fix: "Ensure your route handler function signature accepts exactly one parameter: \"c *gin.Context\"".to_string(),
        });
    }

    None
}
