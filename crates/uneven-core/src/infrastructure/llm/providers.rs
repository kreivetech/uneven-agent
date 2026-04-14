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
            ).await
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
