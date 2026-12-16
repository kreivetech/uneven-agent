use regex::Regex;

fn extract_retry_delay(err_obj: &serde_json::Value) -> Option<String> {
    let details = err_obj.get("details")?.as_array()?;
    for item in details {
        if let Some(delay) = item.get("retryDelay").and_then(|d| d.as_str()) {
            return Some(delay.to_string());
        }
    }
    None
}

fn condense_api_message(msg: &str, retry_delay: Option<String>) -> String {
    let first_line = msg.lines().next().unwrap_or(msg).trim();
    let trimmed = if let Some(idx) = first_line.find("For more information on this error") {
        first_line[..idx].trim()
    } else {
        first_line
    };
    let clean = if trimmed.is_empty() { first_line } else { trimmed };
    match retry_delay {
        Some(delay) if !clean.contains(&delay) => format!("{} (retry in {})", clean, delay),
        _ => clean.to_string(),
    }
}

fn clean_api_error_json(raw: &str) -> Option<String> {
    let start = raw.find(['{', '['])?;
    let end = raw.rfind(['}', ']'])?;
    if start > end {
        return None;
    }
    let json_str = &raw[start..=end];
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) {
        // Case 1: Array of objects (e.g. Gemini)
        if let Some(arr) = val.as_array()
            && let Some(first) = arr.first()
            && let Some(err_obj) = first.get("error")
            && let Some(msg) = err_obj.get("message").and_then(|m| m.as_str())
        {
            let delay = extract_retry_delay(err_obj);
            return Some(condense_api_message(msg, delay));
        }
        // Case 2: Direct object (OpenAI / Claude / Provider compat)
        if let Some(err_obj) = val.get("error")
            && let Some(msg) = err_obj.get("message").and_then(|m| m.as_str())
        {
            let delay = extract_retry_delay(err_obj);
            return Some(condense_api_message(msg, delay));
        }
    }
    None
}

/// Masks API keys, tokens, and secret query parameters before any error formatting.
fn redact_secrets(input: &str) -> String {
    let query_secret_re = Regex::new(
        r"(?i)([?&](?:key|api_key|apikey|token|access_token|secret|auth)=)[^&\s\)\x22']+",
    )
    .unwrap();
    let bearer_re = Regex::new(r"(?i)(Bearer\s+)[A-Za-z0-9._\-]+").unwrap();
    let token_prefix_re = Regex::new(
        r"\b(?:AIza[0-9A-Za-z\-_]{20,}|sk-[A-Za-z0-9\-_]{16,}|xai-[A-Za-z0-9\-_]{16,}|AQ\.[A-Za-z0-9\-_]{16,})",
    )
    .unwrap();

    let s = query_secret_re.replace_all(input, "${1}[REDACTED]");
    let s = bearer_re.replace_all(&s, "${1}[REDACTED]");
    token_prefix_re.replace_all(&s, "[REDACTED]").into_owned()
}

/// Sanitizes the raw error message to hide sensitive technical details
/// while preserving UE-XXXXXXXX codes and presenting friendly messages.
pub fn sanitize_error_msg(raw: &str) -> String {
    let redacted = redact_secrets(raw);
    let raw = redacted.as_str();
    // 1. Extract UE-Code if present (e.g. [UE-05000001])
    let code_re = Regex::new(r"\[UE-[0-9]{8}\]").unwrap();
    let code_match = code_re.find(raw);
    let code = if let Some(m) = code_match {
        m.as_str().to_string()
    } else {
        "[UE-01999999]".to_string()
    };

    // Fast-path friendly whitelist pre-check
    let friendly_re = Regex::new(
        r"(?i)pro license|team license|requires uneven|policy violation|interrupted by user|not initialized|not a git repository|no relationships found|access restricted|file state has changed|license|lockout|webhook|insight|subagent|multi-agent"
    ).unwrap();

    if raw.starts_with("[UE-") && friendly_re.is_match(raw) {
        return raw.to_string();
    }

    // 2. Specialized user-friendly messages for common failures using Regex
    let model_re = Regex::new(r"(?i)(local\s+model|llama|mistral).*not\s+(found|loaded)|cannot\s+open.*models|no\s+such\s+file").unwrap();
    let tokenizer_re = Regex::new(r"(?i)tokenizer not found").unwrap();
    let oom_re = Regex::new(r"(?i)out of memory|insufficient memory|oom").unwrap();
    let timeout_re = Regex::new(r"(?i)timed out|timeout").unwrap();
    let interrupted_re = Regex::new(r"(?i)interrupted").unwrap();
    let permission_re = Regex::new(r"(?i)permission denied|eacces").unwrap();
    let insight_re = Regex::new(r"(?i)insight").unwrap();
    let safe_passthrough_re = Regex::new(r"(?i)gemini|openai|claude|api|fetch|network|connection|write lock|429|quota|rate limit|resource_exhausted").unwrap();
    let db_re = Regex::new(r"(?i)sql|sqlite|database|table|column|relationship").unwrap();

    if model_re.is_match(raw) {
        return format!("{} Local model not found. Run `uneven init` to download it.", code);
    }

    if tokenizer_re.is_match(raw) {
        return format!("{} Model tokenizer missing. Run `uneven init` to reinstall.", code);
    }

    if oom_re.is_match(raw) {
        return format!("{} Not enough memory for local inference. Try a smaller model.", code);
    }

    if timeout_re.is_match(raw) {
        return format!("{} Operation timed out. The hardware may be under too much load.", code);
    }

    if interrupted_re.is_match(raw) {
        return format!("{} Operation was interrupted.", code);
    }

    if permission_re.is_match(raw) {
        return format!("{} Permission denied. Check your file system permissions.", code);
    }

    // Friendly explicit guidance messages take precedence over database masking
    if raw.contains("[UE-03000011]") || insight_re.is_match(raw) {
        return if raw.starts_with("[UE-") { raw.to_string() } else { format!("{} {}", code, raw) };
    }

    // Pass-through for safe networking/API messages, stripping raw JSON payloads and raw URLs
    if safe_passthrough_re.is_match(raw) {
        let search_start = code_match.map(|m| m.end()).unwrap_or(0);
        if let Some(offset_idx) = raw[search_start..].find(['{', '[']) {
            let start_idx = search_start + offset_idx;
            let prefix = raw[..start_idx].trim_end_matches([' ', ':', ',']);
            let json_part = &raw[start_idx..];
            if let Some(clean_msg) = clean_api_error_json(json_part) {
                let formatted = format!("{}: {}", prefix, clean_msg);
                return if formatted.starts_with("[UE-") || formatted.contains("[UE-") {
                    formatted
                } else {
                    format!("{} {}", code, formatted)
                };
            }
        }
        let raw_lower = raw.to_lowercase();
        if raw_lower.contains("error sending request for url")
            || raw_lower.contains("http://")
            || raw_lower.contains("https://")
        {
            return format!(
                "{} Network request failed while contacting the AI provider. Check your internet connection and try again.",
                code
            );
        }
        return if raw.starts_with("[UE-") { raw.to_string() } else { format!("{} {}", code, raw) };
    }

    if db_re.is_match(raw) {
        return format!("{} Database operation failed. Check your config and whitelisted tables.", code);
    }

    // 3. Final Fallback: Mask raw technical details unless it matches a friendly whitelist
    if raw.starts_with("[UE-") {
        if friendly_re.is_match(raw) {
            raw.to_string()
        } else {
            let category = if code.len() >= 6 {
                &code[4..6]
            } else {
                "01"
            };
            match category {
                "02" => format!("{} Configuration or security error.", code),
                "03" => format!("{} Infrastructure error.", code),
                "04" => format!("{} Knowledge base error.", code),
                "05" => format!("{} LLM inference error.", code),
                "06" => format!("{} Automation or watcher error.", code),
                "07" => format!("{} Security analyzer error.", code),
                _ => format!("{} Internal engine error.", code),
            }
        }
    } else {
        format!("{} Internal engine error.", code)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sanitize_prefixed_gemini_429_quota_json() {
        let raw = r#"Synthesis phase failed: [UE-05000001] LLM error: API error (status 429): [{
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits.\n* Quota exceeded for metric: input_token_count",
    "status": "RESOURCE_EXHAUSTED",
    "details": [
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "29s" }
    ]
  }
}]"#;
        let sanitized = sanitize_error_msg(raw);
        assert_eq!(
            sanitized,
            "Synthesis phase failed: [UE-05000001] LLM error: API error (status 429): You exceeded your current quota, please check your plan and billing details. (retry in 29s)"
        );
    }

    #[test]
    fn test_sanitize_redacts_url_api_keys_and_tokens() {
        let raw = "[UE-05000001] Draft phase failed: [UE-05000001] LLM error: HTTP request failed: error sending request for url (https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?key=AQ.Ab8RN6ExampleSecretKey1234567890)";
        let sanitized = sanitize_error_msg(raw);
        assert!(!sanitized.contains("AQ.Ab8RN6ExampleSecretKey1234567890"));
        assert!(!sanitized.contains("https://"));
        assert!(!sanitized.contains("error sending request for url"));
        assert!(sanitized.starts_with("[UE-05000001]"));

        let bearer_raw = "OpenAI API error: Bearer sk-proj-abcdef1234567890abcdef";
        let bearer_sanitized = sanitize_error_msg(bearer_raw);
        assert!(!bearer_sanitized.contains("sk-proj-abcdef1234567890abcdef"));
        assert!(bearer_sanitized.contains("Bearer [REDACTED]"));
    }
}
