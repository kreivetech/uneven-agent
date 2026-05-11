//! LLM provider routing
//!
//! Routes requests to the appropriate LLM provider:
//! - local: embedded LLM via Candle
//! - openai: OpenAI API
//! - claude: Anthropic Claude
//! - gemini: Google Gemini
//! - ollama: Local Ollama instance

use crate::UnevenError;

#[derive(Clone, Debug)]
pub enum Provider {
    Local,
    OpenAi,
    Claude,
    Gemini,
    Ollama,
}

impl Provider {
    pub fn from_string(s: &str) -> Result<Self, UnevenError> {
        match s.to_lowercase().as_str() {
            "local" => Ok(Provider::Local),
            "openai" => Ok(Provider::OpenAi),
            "claude" => Ok(Provider::Claude),
            "gemini" => Ok(Provider::Gemini),
            "ollama" => Ok(Provider::Ollama),
            _ => Err(UnevenError::LlmError(format!("Unknown provider: {}", s))),
        }
    }
}


pub async fn route_inference(
    provider: Provider,
    prompt: &str,
    max_tokens: usize,
) -> Result<String, UnevenError> {
    match provider {
        Provider::Local => {
            super::inference::run_inference(
                prompt, max_tokens,
                0.0, None, 1.1, 2048,
                None,
            ).await
            .map(|(text, _)| text)
        }
        Provider::OpenAi => {
            Err(UnevenError::LlmError(
                "OpenAI provider not yet implemented".to_string(),
            ))
        }
        Provider::Claude => {
            Err(UnevenError::LlmError(
                "Claude provider not yet implemented".to_string(),
            ))
        }
        Provider::Gemini => {
            Err(UnevenError::LlmError(
                "Gemini provider not yet implemented".to_string(),
            ))
        }
        Provider::Ollama => {
            Err(UnevenError::LlmError(
                "Ollama provider not yet implemented".to_string(),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_valid_providers_parse() {
        for s in &["local", "openai", "claude", "gemini", "ollama"] {
            assert!(Provider::from_string(s).is_ok(), "failed for: {s}");
        }
    }

    #[test]
    fn provider_parsing_is_case_insensitive() {
        assert!(matches!(Provider::from_string("LOCAL"), Ok(Provider::Local)));
        assert!(matches!(Provider::from_string("OpenAI"), Ok(Provider::OpenAi)));
        assert!(matches!(Provider::from_string("CLAUDE"), Ok(Provider::Claude)));
        assert!(matches!(Provider::from_string("Gemini"), Ok(Provider::Gemini)));
        assert!(matches!(Provider::from_string("OLLAMA"), Ok(Provider::Ollama)));
    }

    #[test]
    fn unknown_provider_returns_err() {
        assert!(Provider::from_string("mistral").is_err());
        assert!(Provider::from_string("").is_err());
        assert!(Provider::from_string("  openai  ").is_err()); // whitespace not trimmed
    }

    #[test]
    fn error_message_contains_provider_name() {
        let err = Provider::from_string("unknown-llm").unwrap_err();
        assert!(err.to_string().contains("unknown-llm"), "{err}");
    }

    // ── route_inference: non-local providers return stub errors ───────────────

    #[tokio::test]
    async fn route_inference_openai_returns_not_implemented_error() {
        let err = route_inference(Provider::OpenAi, "hello", 128).await.unwrap_err();
        assert!(matches!(err, crate::UnevenError::LlmError(_)));
        assert!(err.to_string().contains("OpenAI") || err.to_string().contains("not yet implemented"));
    }

    #[tokio::test]
    async fn route_inference_claude_returns_not_implemented_error() {
        let err = route_inference(Provider::Claude, "hello", 128).await.unwrap_err();
        assert!(matches!(err, crate::UnevenError::LlmError(_)));
    }

    #[tokio::test]
    async fn route_inference_gemini_returns_not_implemented_error() {
        let err = route_inference(Provider::Gemini, "hello", 128).await.unwrap_err();
        assert!(matches!(err, crate::UnevenError::LlmError(_)));
    }

    #[tokio::test]
    async fn route_inference_ollama_returns_not_implemented_error() {
        let err = route_inference(Provider::Ollama, "hello", 128).await.unwrap_err();
        assert!(matches!(err, crate::UnevenError::LlmError(_)));
    }

    // ── Provider::from_string whitespace not trimmed ──────────────────────────

    #[test]
    fn provider_from_string_with_spaces_returns_err() {
        assert!(Provider::from_string(" openai").is_err());
        assert!(Provider::from_string("openai ").is_err());
        assert!(Provider::from_string(" ").is_err());
    }
}
