//! LLM provider routing
//!
//! Routes requests to the appropriate LLM provider:
//! - local: embedded LLM via Candle
//! - openai: OpenAI API
//! - claude: Anthropic Claude
//! - gemini: Google Gemini
//! - ollama: Local Ollama instance

use crate::error::TimoroError;

#[derive(Clone, Debug)]
pub enum Provider {
    Local,
    OpenAi,
    Claude,
    Gemini,
    Ollama,
}

impl Provider {
    pub fn from_string(s: &str) -> Result<Self, TimoroError> {
        match s.to_lowercase().as_str() {
            "local" => Ok(Provider::Local),
            "openai" => Ok(Provider::OpenAi),
            "claude" => Ok(Provider::Claude),
            "gemini" => Ok(Provider::Gemini),
            "ollama" => Ok(Provider::Ollama),
            _ => Err(TimoroError::LlmError(format!("Unknown provider: {}", s))),
        }
    }
}

pub async fn route_inference(
    provider: Provider,
    prompt: &str,
    max_tokens: usize,
) -> Result<String, TimoroError> {
    match provider {
        Provider::Local => {
            super::inference::run_inference(prompt, max_tokens).await
        }
        Provider::OpenAi => {
            Err(TimoroError::LlmError(
                "OpenAI provider not yet implemented".to_string(),
            ))
        }
        Provider::Claude => {
            Err(TimoroError::LlmError(
                "Claude provider not yet implemented".to_string(),
            ))
        }
        Provider::Gemini => {
            Err(TimoroError::LlmError(
                "Gemini provider not yet implemented".to_string(),
            ))
        }
        Provider::Ollama => {
            Err(TimoroError::LlmError(
                "Ollama provider not yet implemented".to_string(),
            ))
        }
    }
}
