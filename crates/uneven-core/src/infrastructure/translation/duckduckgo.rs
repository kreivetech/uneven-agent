use once_cell::sync::Lazy;
use serde::Deserialize;
use std::sync::Arc;
use tokio::sync::RwLock;

static DDG_TRANSLATOR: Lazy<DuckDuckGoTranslator> = Lazy::new(DuckDuckGoTranslator::new);

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct TranslationResponse {
    #[serde(default)]
    translated: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

pub struct DuckDuckGoTranslator {
    client: reqwest::Client,
    cached_vqd: Arc<RwLock<Option<String>>>,
}

impl Default for DuckDuckGoTranslator {
    fn default() -> Self {
        Self::new()
    }
}

impl DuckDuckGoTranslator {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .build()
            .unwrap_or_default();

        Self {
            client,
            cached_vqd: Arc::new(RwLock::new(None)),
        }
    }

    /// Fetches a fresh session `vqd` token from DuckDuckGo.
    async fn fetch_vqd(&self) -> Option<String> {
        let resp = self
            .client
            .get("https://duckduckgo.com/?q=translate")
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            )
            .send()
            .await
            .ok()?;

        // 1. Try header
        if let Some(h) = resp.headers().get("x-vqd-4") {
            if let Ok(v) = h.to_str() {
                return Some(v.to_string());
            }
        }

        // 2. Try HTML body regex
        let html = resp.text().await.ok()?;
        static RE_VQD: Lazy<regex::Regex> =
            Lazy::new(|| regex::Regex::new(r#"vqd="([^"]+)""#).unwrap());

        RE_VQD.captures(&html).map(|c| c.get(1).unwrap().as_str().to_string())
    }

    /// Translates input text into English using DuckDuckGo's keyless translation endpoint.
    /// If translation fails, or if offline, safely falls back to the original text.
    pub async fn translate_to_english(&self, text: &str) -> String {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return text.to_string();
        }

        // Quick heuristic: If purely ASCII and no common non-English keywords, avoid redundant call
        let is_ascii = trimmed.is_ascii();
        let has_pt_markers = trimmed
            .split_whitespace()
            .any(|w| matches!(w.to_lowercase().as_str(), "crie" | "criar" | "fazer" | "faça" | "para" | "com" | "não" | "uma" | "este" | "está" | "ajuste" | "adicione" | "mude"));

        if is_ascii && !has_pt_markers {
            return text.to_string();
        }

        // Acquire or refresh vqd token
        let mut vqd = {
            let r = self.cached_vqd.read().await;
            r.clone()
        };

        if vqd.is_none() {
            if let Some(new_vqd) = self.fetch_vqd().await {
                *self.cached_vqd.write().await = Some(new_vqd.clone());
                vqd = Some(new_vqd);
            }
        }

        let Some(current_vqd) = vqd else {
            return text.to_string();
        };

        // Attempt translation
        let url = format!(
            "https://duckduckgo.com/translation.js?query=translate&vqd={}&from=pt&to=en",
            current_vqd
        );

        let req = self
            .client
            .post(&url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            )
            .header("Content-Type", "text/plain;charset=UTF-8")
            .header("Referer", "https://duckduckgo.com/")
            .body(trimmed.to_string());

        let Ok(resp) = req.send().await else {
            return text.to_string();
        };

        if resp.status().is_success() {
            if let Ok(payload) = resp.json::<TranslationResponse>().await {
                if let Some(translated) = payload.translated {
                    if !translated.trim().is_empty() {
                        return translated;
                    }
                }
            }
        } else {
            // Invalidate cached vqd if expired or unauthorized
            *self.cached_vqd.write().await = None;
        }

        text.to_string()
    }
}

/// Convenience global function to translate a user prompt to English.
pub async fn translate_prompt_to_english(text: &str) -> String {
    DDG_TRANSLATOR.translate_to_english(text).await
}
