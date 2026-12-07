use anyhow::Error;
pub use uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg;

pub fn handle_error(err: Error) {
    let root_cause = err.root_cause();
    let sanitized_msg = sanitize_error_msg(&root_cause.to_string());
    
    // Extrapolate the label/context from the anyhow context chain
    let full_msg = err.to_string();
    let root_msg = root_cause.to_string();
    
    let label = if full_msg.len() > root_msg.len() {
        let suffix = format!(": {}", root_msg);
        if full_msg.ends_with(&suffix) {
            full_msg[..full_msg.len() - suffix.len()].to_string()
        } else {
            "Command failed".to_string()
        }
    } else {
        "Error".to_string()
    };

    eprintln!("\n  {} {}: {}", 
        crate::ui::truecolor_bold("✗", 255, 107, 53),
        crate::ui::truecolor_bold(&label, 255, 107, 53),
        crate::ui::truecolor(&sanitized_msg, 232, 237, 245)
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sanitize_error_msg_model_not_found() {
        let raw = "Error: local model llama-3.2 not found";
        let sanitized = sanitize_error_msg(raw);
        assert!(sanitized.contains("Local model not found. Run `uneven init` to download it."));
        assert!(sanitized.contains("[UE-01999999]"));
    }

    #[test]
    fn test_sanitize_error_msg_oom() {
        let raw = "[UE-05000003] out of memory during inference";
        let sanitized = sanitize_error_msg(raw);
        assert!(sanitized.contains("Not enough memory for local inference."));
        assert!(sanitized.starts_with("[UE-05000003]"));
    }

    #[test]
    fn test_sanitize_error_msg_database() {
        let raw = "no such table: users in SQL execution";
        let sanitized = sanitize_error_msg(raw);
        assert!(sanitized.contains("Database operation failed."));
        assert!(sanitized.contains("[UE-01999999]"));
    }

    #[test]
    fn test_sanitize_error_msg_whitelist_pro_license() {
        let raw = "[UE-01000005] This feature requires Uneven Pro.";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-01000005] This feature requires Uneven Pro.");
    }

    #[test]
    fn test_sanitize_error_msg_mask_internal_io() {
        let raw = "[UE-03000001] IO error: file not found (os error 2) at /path/to/some/file";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-03000001] Infrastructure error.");
    }

    #[test]
    fn test_sanitize_error_msg_knowledge_base() {
        let raw = "[UE-04000001] Knowledge base error: Search index parsing failed: unexpected token on line 1";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-04000001] Knowledge base error.");
    }

    #[test]
    fn test_sanitize_error_msg_mask_unknown_category() {
        let raw = "[UE-99000001] Unknown runtime exception: thread panicked";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-99000001] Internal engine error.");
    }

    #[test]
    fn test_sanitize_error_msg_whitelist_license() {
        let raw = "[UE-02000001] team license is required to activate this feature.";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-02000001] team license is required to activate this feature.");
    }

    #[test]
    fn test_sanitize_error_msg_gemini_quota() {
        let raw = "[UE-05000001] LLM error: Gemini API error (429 Too Many Requests): [{\n  \"error\": {\n    \"code\": 429,\n    \"message\": \"Quota exceeded.\",\n    \"status\": \"RESOURCE_EXHAUSTED\"\n  }\n}]";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-05000001] LLM error: Gemini API error (429 Too Many Requests): Quota exceeded.");
    }

    #[test]
    fn test_sanitize_error_msg_openai_insufficient_balance() {
        let raw = "[UE-05000001] LLM error: Provider API error (402 Payment Required): {\"error\":{\"message\":\"Insufficient Balance\",\"type\":\"unknown_error\",\"param\":null,\"code\":\"invalid_request_error\"}}";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-05000001] LLM error: Provider API error (402 Payment Required): Insufficient Balance");
    }

    #[test]
    fn test_sanitize_error_msg_subagents() {
        let raw = "[UE-06000012] Subagent LLM initialization failed: provider connection timed out";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-06000012] Subagent LLM initialization failed: provider connection timed out");

        let raw = "[UE-06000013] Subagent inference failed: API error (503)";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-06000013] Subagent inference failed: API error (503)");

        let raw = "[UE-06000014] Subagent file write failed: read-only filesystem";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-06000014] Subagent file write failed: read-only filesystem");

        let raw = "[UE-06000015] Subagent file modification limit exceeded";
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(sanitized, "[UE-06000015] Subagent file modification limit exceeded");
    }
}
