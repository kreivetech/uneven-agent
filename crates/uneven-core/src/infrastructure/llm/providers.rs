//! LLM provider routing and bridge to llmcraft
//!
//! Routes requests to local inference (Candle) or delegates to `llmcraft`
//! for cloud and remote LLM providers (OpenAI, Claude, Gemini, Ollama, DeepSeek, Mistral, Groq).

use crate::UnevenError;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Provider {
    Local,
    OpenAi,
    Claude,
    Gemini,
    Ollama,
    DeepSeek,
    Mistral,
    Groq,
    Xai,
}

impl Provider {
    pub fn from_string(s: &str) -> Result<Self, UnevenError> {
        match s {
            "local" => Ok(Provider::Local),
            "openai" => Ok(Provider::OpenAi),
            "claude" => Ok(Provider::Claude),
            "gemini" => Ok(Provider::Gemini),
            "ollama" => Ok(Provider::Ollama),
            "deepseek" => Ok(Provider::DeepSeek),
            "mistral" => Ok(Provider::Mistral),
            "groq" => Ok(Provider::Groq),
            "xai" | "grok" => Ok(Provider::Xai),
            _ => Err(UnevenError::LlmError(format!("Unknown provider: {}", s))),
        }
    }

    pub fn to_llmcraft_provider(&self) -> Result<llmcraft::Provider, UnevenError> {
        match self {
            Provider::OpenAi => Ok(llmcraft::Provider::OpenAi),
            Provider::Claude => Ok(llmcraft::Provider::Claude),
            Provider::Gemini => Ok(llmcraft::Provider::Gemini),
            Provider::Ollama => Ok(llmcraft::Provider::Ollama),
            Provider::DeepSeek => Ok(llmcraft::Provider::DeepSeek),
            Provider::Mistral => Ok(llmcraft::Provider::Mistral),
            Provider::Groq => Ok(llmcraft::Provider::Groq),
            Provider::Xai => Ok(llmcraft::Provider::Xai),
            Provider::Local => Err(UnevenError::LlmError(
                "Local provider is not routed through external client".to_string(),
            )),
        }
    }

    /// Returns `llmcraft::ProviderCapabilities` for remote/Ollama providers, or `None` for local Candle.
    pub fn capabilities(&self) -> Option<llmcraft::ProviderCapabilities> {
        self.to_llmcraft_provider().ok().map(|p| p.capabilities())
    }

    pub fn supports_json_schema(&self) -> bool {
        self.capabilities().map(|c| c.json_schema).unwrap_or(false)
    }

    pub fn supports_images(&self) -> bool {
        self.capabilities().map(|c| c.images).unwrap_or(false)
    }

    pub fn supports_files(&self) -> bool {
        self.capabilities().map(|c| c.files).unwrap_or(false)
    }

    pub fn supports_image_generation(&self) -> bool {
        self.capabilities()
            .map(|c| c.image_generation)
            .unwrap_or(false)
    }
}

fn map_llmcraft_error(err: llmcraft::LlmError) -> UnevenError {
    match err {
        llmcraft::LlmError::UnsupportedFeature { provider, feature } => UnevenError::LlmError(
            format!("Provider '{}' does not support {}", provider, feature),
        ),
        llmcraft::LlmError::Validation(msg) => UnevenError::LlmError(format!("Invalid LLM request: {}", msg)),
        other => UnevenError::LlmError(other.to_string()),
    }
}

#[derive(Debug, Clone, Default)]
pub struct ProviderResponse {
    pub content: String,
    pub parts: Vec<llmcraft::ContentPart>,
    pub prompt_tokens: Option<usize>,
    pub completion_tokens: Option<usize>,
    pub remaining_requests: Option<usize>,
    pub remaining_tokens: Option<usize>,
    pub limit_requests: Option<usize>,
    pub limit_tokens: Option<usize>,
    pub reset_requests: Option<f64>,
    pub reset_tokens: Option<f64>,
}

fn get_active_reasoning_effort() -> Option<String> {
    let project_root = crate::infrastructure::config::loader::find_project_root(None);
    if let Ok(config) = crate::infrastructure::config::loader::load_config(&project_root) {
        config.brain.reasoning_effort
    } else {
        None
    }
}

fn build_llmcraft_params(
    prompt: &str,
    system: Option<&str>,
    history: Option<&[(String, String)]>,
    max_tokens: usize,
    temperature: f64,
) -> llmcraft::CompletionParams {
    let mut params = llmcraft::CompletionParams::new(prompt)
        .with_max_tokens(max_tokens)
        .with_temperature(temperature);

    if let Some(sys) = system {
        params = params.with_system(sys);
    }

    if let Some(hist) = history {
        params = params.with_history_tuples(hist);
    }

    if let Some(effort) = get_active_reasoning_effort() {
        params = params.with_reasoning_effort(effort);
    }

    params
}

pub async fn route_inference(
    provider: Provider,
    model: &str,
    prompt: &str,
    system: Option<&str>,
    history: Option<&[(String, String)]>,
    max_tokens: usize,
    temperature: f64,
) -> Result<ProviderResponse, UnevenError> {
    match provider {
        Provider::Local => {
            let local_prompt = super::inference::format_local_prompt_with_history(prompt, history);
            let infer_cfg = super::inference::InferConfig {
                max_tokens,
                temperature,
                top_p: None,
                repeat_penalty: 1.1,
                max_context: 2048,
                grammar: None,
            };
            let (text, _) =
                super::inference::run_inference_with_config(&local_prompt, system, &infer_cfg)
                    .await?;
            Ok(ProviderResponse {
                content: text,
                ..Default::default()
            })
        }
        ref external => {
            let craft_provider = external.to_llmcraft_provider()?;
            let params = build_llmcraft_params(prompt, system, history, max_tokens, temperature);
            craft_provider
                .validate_params(&params)
                .map_err(map_llmcraft_error)?;

            let client = llmcraft::LlmClient::builder(craft_provider)
                .model(model)
                .build()
                .map_err(map_llmcraft_error)?;

            let res = client
                .complete_with_params(params)
                .await
                .map_err(map_llmcraft_error)?;

            Ok(ProviderResponse {
                content: res.content,
                parts: res.parts,
                prompt_tokens: res.usage.as_ref().map(|u| u.prompt_tokens),
                completion_tokens: res.usage.as_ref().map(|u| u.completion_tokens),
                remaining_requests: res.rate_limits.remaining_requests,
                remaining_tokens: res.rate_limits.remaining_tokens,
                limit_requests: res.rate_limits.limit_requests,
                limit_tokens: res.rate_limits.limit_tokens,
                reset_requests: res.rate_limits.reset_requests,
                reset_tokens: res.rate_limits.reset_tokens,
            })
        }
    }
}

pub async fn route_inference_streaming<F>(
    provider: Provider,
    model: &str,
    prompt: &str,
    system: Option<&str>,
    history: Option<&[(String, String)]>,
    max_tokens: usize,
    temperature: f64,
    on_token: F,
) -> Result<ProviderResponse, UnevenError>
where
    F: Fn(String) + Send + Sync + 'static,
{
    match provider {
        Provider::Local => {
            let local_prompt = super::inference::format_local_prompt_with_history(prompt, history);
            let infer_cfg = super::inference::InferConfig {
                max_tokens,
                temperature,
                top_p: None,
                repeat_penalty: 1.1,
                max_context: 2048,
                grammar: None,
            };
            let (text, _) = super::inference::run_inference_streaming_with_config(
                &local_prompt,
                system,
                &infer_cfg,
                on_token,
            )
            .await?;
            Ok(ProviderResponse {
                content: text,
                ..Default::default()
            })
        }
        ref external => {
            let craft_provider = external.to_llmcraft_provider()?;
            let params = build_llmcraft_params(prompt, system, history, max_tokens, temperature);
            craft_provider
                .validate_params(&params)
                .map_err(map_llmcraft_error)?;

            let client = llmcraft::LlmClient::builder(craft_provider)
                .model(model)
                .build()
                .map_err(map_llmcraft_error)?;

            let res = client
                .stream_with_params(params, on_token)
                .await
                .map_err(map_llmcraft_error)?;

            Ok(ProviderResponse {
                content: res.content,
                parts: res.parts,
                prompt_tokens: res.usage.as_ref().map(|u| u.prompt_tokens),
                completion_tokens: res.usage.as_ref().map(|u| u.completion_tokens),
                remaining_requests: res.rate_limits.remaining_requests,
                remaining_tokens: res.rate_limits.remaining_tokens,
                limit_requests: res.rate_limits.limit_requests,
                limit_tokens: res.rate_limits.limit_tokens,
                reset_requests: res.rate_limits.reset_requests,
                reset_tokens: res.rate_limits.reset_tokens,
            })
        }
    }
}

/// Sends a multimodal request (input `ContentPart`s and/or `OutputModality`) through `llmcraft`,
/// enforcing `Provider::validate_params` pre-flight capability checks.
pub async fn route_multimodal_inference(
    provider: Provider,
    model: &str,
    parts: Vec<llmcraft::ContentPart>,
    system: Option<&str>,
    max_tokens: usize,
    temperature: f64,
    output_modalities: Option<Vec<llmcraft::OutputModality>>,
) -> Result<ProviderResponse, UnevenError> {
    let craft_provider = provider.to_llmcraft_provider()?;
    let mut params = llmcraft::CompletionParams::new(llmcraft::MessageContent::Parts(parts))
        .with_max_tokens(max_tokens)
        .with_temperature(temperature);

    if let Some(sys) = system {
        params = params.with_system(sys);
    }
    if let Some(mods) = output_modalities {
        params = params.with_output_modalities(mods);
    }

    craft_provider
        .validate_params(&params)
        .map_err(map_llmcraft_error)?;

    let client = llmcraft::LlmClient::builder(craft_provider)
        .model(model)
        .build()
        .map_err(map_llmcraft_error)?;

    let res = client
        .complete_with_params(params)
        .await
        .map_err(map_llmcraft_error)?;

    Ok(ProviderResponse {
        content: res.content,
        parts: res.parts,
        prompt_tokens: res.usage.as_ref().map(|u| u.prompt_tokens),
        completion_tokens: res.usage.as_ref().map(|u| u.completion_tokens),
        remaining_requests: res.rate_limits.remaining_requests,
        remaining_tokens: res.rate_limits.remaining_tokens,
        limit_requests: res.rate_limits.limit_requests,
        limit_tokens: res.rate_limits.limit_tokens,
        reset_requests: res.rate_limits.reset_requests,
        reset_tokens: res.rate_limits.reset_tokens,
    })
}

/// Generates an image using `llmcraft::LlmClient::generate_image` across Gemini, OpenAI, and xAI.
pub async fn route_image_generation(
    provider: Provider,
    model: &str,
    prompt: &str,
) -> Result<ProviderResponse, UnevenError> {
    let craft_provider = provider.to_llmcraft_provider()?;
    let params = llmcraft::ImageGenerationParams::new(prompt);
    let client = llmcraft::LlmClient::builder(craft_provider)
        .model(model)
        .build()
        .map_err(map_llmcraft_error)?;

    let res = client
        .generate_image(params)
        .await
        .map_err(map_llmcraft_error)?;

    Ok(ProviderResponse {
        content: res.content,
        parts: res.parts,
        prompt_tokens: res.usage.as_ref().map(|u| u.prompt_tokens),
        completion_tokens: res.usage.as_ref().map(|u| u.completion_tokens),
        remaining_requests: res.rate_limits.remaining_requests,
        remaining_tokens: res.rate_limits.remaining_tokens,
        limit_requests: res.rate_limits.limit_requests,
        limit_tokens: res.rate_limits.limit_tokens,
        reset_requests: res.rate_limits.reset_requests,
        reset_tokens: res.rate_limits.reset_tokens,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_valid_providers_parse() {
        for s in &[
            "local", "openai", "claude", "gemini", "ollama", "deepseek", "mistral", "groq", "xai", "grok",
        ] {
            assert!(Provider::from_string(s).is_ok(), "failed for: {s}");
        }
    }

    #[test]
    fn unknown_provider_returns_err() {
        assert!(Provider::from_string("mistral-unknown").is_err());
        assert!(Provider::from_string("").is_err());
    }

    #[test]
    fn test_provider_capabilities_respect_provider_matrix() {
        assert!(Provider::OpenAi.supports_json_schema());
        assert!(Provider::Claude.supports_json_schema());
        assert!(Provider::Gemini.supports_json_schema());
        assert!(!Provider::Local.supports_json_schema());

        assert!(Provider::Gemini.supports_images());
        assert!(Provider::Gemini.supports_image_generation());
        assert!(Provider::OpenAi.supports_image_generation());
        assert!(Provider::Xai.supports_image_generation());
        assert!(Provider::Claude.supports_files());
        assert!(!Provider::Claude.supports_image_generation());
        assert!(!Provider::Local.supports_images());
        assert!(!Provider::Local.supports_files());
    }
}
