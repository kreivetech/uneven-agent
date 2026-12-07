use crate::domain::config::BrainConfig;
use crate::infrastructure::llm::pricing;
use crate::infrastructure::llm::providers::{self, Provider};
use crate::infrastructure::patch::is_safe_path;
use crate::UnevenError;
use base64::Engine as _;
use llmcraft::{AudioFormat, ContentPart, ImageDetail, MediaSource};
use std::fs;
use std::path::Path;

const MAX_MEDIA_BYTES: u64 = 20 * 1024 * 1024;

/// Supported dedicated image-generation models (kept separate from chat/coding selectors).
pub const IMAGE_MODEL_CATALOG: &[(&str, &str, &str, &str)] = &[
    ("auto", "auto", "Auto (Available Key)", "Uses configured Gemini, OpenAI, or xAI key"),
    ("gemini", "gemini-3.1-flash-image", "Gemini 3.1 Flash Image", "Google Gemini image generation"),
    ("openai", "gpt-image-2.6", "GPT Image 2.6", "OpenAI image generation"),
    ("openai", "gpt-image-2.5", "GPT Image 2.5", "OpenAI image generation"),
    ("xai", "grok-imagine-image-2.0", "Grok Imagine 2.0", "xAI Grok image generation"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaViewerKind {
    Image,
    Audio,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum MediaKind {
    Image { mime: &'static str },
    Audio { format: AudioFormat },
}

fn detect_viewer_mime(path: &str) -> Option<(MediaViewerKind, &'static str)> {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => Some((MediaViewerKind::Image, "image/png")),
        "jpg" | "jpeg" => Some((MediaViewerKind::Image, "image/jpeg")),
        "webp" => Some((MediaViewerKind::Image, "image/webp")),
        "gif" => Some((MediaViewerKind::Image, "image/gif")),
        "svg" => Some((MediaViewerKind::Image, "image/svg+xml")),
        "mp3" => Some((MediaViewerKind::Audio, "audio/mp3")),
        "wav" => Some((MediaViewerKind::Audio, "audio/wav")),
        "ogg" => Some((MediaViewerKind::Audio, "audio/ogg")),
        "flac" => Some((MediaViewerKind::Audio, "audio/flac")),
        "webm" => Some((MediaViewerKind::Audio, "audio/webm")),
        _ => None,
    }
}

fn detect_media_kind(rel_path: &str) -> Option<MediaKind> {
    let ext = Path::new(rel_path)
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => Some(MediaKind::Image { mime: "image/png" }),
        "jpg" | "jpeg" => Some(MediaKind::Image { mime: "image/jpeg" }),
        "webp" => Some(MediaKind::Image { mime: "image/webp" }),
        "gif" => Some(MediaKind::Image { mime: "image/gif" }),
        "mp3" => Some(MediaKind::Audio {
            format: AudioFormat::Mp3,
        }),
        "wav" => Some(MediaKind::Audio {
            format: AudioFormat::Wav,
        }),
        "ogg" => Some(MediaKind::Audio {
            format: AudioFormat::Ogg,
        }),
        "flac" => Some(MediaKind::Audio {
            format: AudioFormat::Flac,
        }),
        "webm" => Some(MediaKind::Audio {
            format: AudioFormat::Webm,
        }),
        _ => None,
    }
}

fn sanitize_media_filename(raw: &str) -> String {
    let base = Path::new(raw.trim())
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("generated.png");

    let mut clean: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();

    while clean.starts_with('.') {
        clean.remove(0);
    }

    if clean.is_empty() {
        clean = format!("generated_{}.png", chrono::Utc::now().timestamp());
    }

    let lower = clean.to_ascii_lowercase();
    if !(lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".webp"))
    {
        clean.push_str(".png");
    }

    clean
}

/// Dedicated multimodal subagent service for analyzing workspace images/audio
/// and generating images into `.uneven/cache/media/` without polluting text history.
pub struct MediaService;

impl MediaService {
    /// Returns `true` if `rel_path` has a supported image or audio extension.
    pub fn is_supported_media_path(rel_path: &str) -> bool {
        detect_media_kind(rel_path).is_some()
    }

    /// Returns the viewer kind if `path` is a previewable image (including `.svg`) or audio file.
    pub fn viewer_kind_for_path(path: &str) -> Option<MediaViewerKind> {
        detect_viewer_mime(path).map(|(kind, _)| kind)
    }

    /// Reads an image or audio file from disk and encodes it as a `data:<mime>;base64,...` URI
    /// for safe in-editor preview.
    pub fn read_media_data_uri(abs_path: &Path) -> Result<(MediaViewerKind, String), UnevenError> {
        let path_str = abs_path.to_string_lossy();
        let (kind, mime) = detect_viewer_mime(&path_str).ok_or_else(|| {
            UnevenError::LlmError("Unsupported media format for preview.".to_string())
        })?;
        if !abs_path.is_file() {
            return Err(UnevenError::IoError(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "Media file not found.",
            )));
        }
        let meta = fs::metadata(abs_path)?;
        if meta.len() > MAX_MEDIA_BYTES {
            return Err(UnevenError::LlmError(
                "Media file exceeds the 20 MB preview limit.".to_string(),
            ));
        }
        let bytes = fs::read(abs_path)?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Ok((kind, format!("data:{};base64,{}", mime, encoded)))
    }

    /// Reads an image or audio file inside `root`, encodes it to base64, and asks the
    /// configured multimodal provider to analyze it with `question`.
    pub async fn analyze_media(
        root: &Path,
        rel_path: &str,
        question: &str,
        brain: &BrainConfig,
    ) -> Result<String, UnevenError> {
        if !is_safe_path(rel_path, root, &[]) {
            return Err(UnevenError::SecurityError(format!(
                "Unsafe media path rejected: '{}'",
                rel_path
            )));
        }

        let abs_path = root.join(rel_path);
        if !abs_path.is_file() {
            return Err(UnevenError::IoError(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("Media file not found: {}", rel_path),
            )));
        }

        let meta = fs::metadata(&abs_path)?;
        if meta.len() > MAX_MEDIA_BYTES {
            return Err(UnevenError::LlmError(format!(
                "Media file '{}' exceeds the 20 MB limit.",
                rel_path
            )));
        }

        let kind = detect_media_kind(rel_path).ok_or_else(|| {
            UnevenError::LlmError(format!(
                "Unsupported media format for '{}'. Supported: png, jpg, webp, gif, mp3, wav, ogg, flac, webm.",
                rel_path
            ))
        })?;

        let provider = Provider::from_string(&brain.provider)?;
        let caps = provider.capabilities().ok_or_else(|| {
            UnevenError::LlmError(
                "Local provider does not support multimodal media analysis.".to_string(),
            )
        })?;

        let bytes = fs::read(&abs_path)?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);

        let media_part = match kind {
            MediaKind::Image { mime } => {
                if !caps.images {
                    return Err(UnevenError::LlmError(format!(
                        "Provider '{}' does not support image analysis.",
                        brain.provider
                    )));
                }
                ContentPart::Image {
                    source: MediaSource::base64(mime, encoded),
                    detail: Some(ImageDetail::Auto),
                }
            }
            MediaKind::Audio { format } => {
                if !caps.audio_input {
                    return Err(UnevenError::LlmError(format!(
                        "Provider '{}' does not support audio analysis.",
                        brain.provider
                    )));
                }
                let mime = format.default_mime_type().to_string();
                ContentPart::Audio {
                    source: MediaSource::base64(mime, encoded),
                    format,
                }
            }
        };

        let parts = vec![ContentPart::Text(question.to_string()), media_part];
        let resp = providers::route_multimodal_inference(
            provider,
            &brain.model,
            parts,
            Some("You are a precise multimodal analyst. Answer the user's question about the attached media concisely and accurately."),
            brain.max_tokens.max(1024),
            0.2,
            None,
        )
        .await?;

        if let (Some(pt), Some(ct)) = (resp.prompt_tokens, resp.completion_tokens) {
            let _ = pricing::register_call(root, &brain.model, pt, ct);
        }

        Ok(resp.content)
    }

    /// Generates an image using `brain` and saves it under `.uneven/cache/media/<filename>`,
    /// returning the relative cache path on success.
    pub async fn generate_image(
        root: &Path,
        filename: &str,
        prompt: &str,
        brain: &BrainConfig,
    ) -> Result<String, UnevenError> {
        let clean_name = sanitize_media_filename(filename);
        let rel_cache_path = format!(".uneven/cache/media/{}", clean_name);
        if !is_safe_path(&rel_cache_path, root, &[]) {
            return Err(UnevenError::SecurityError(
                "Unsafe cache target for generated image.".to_string(),
            ));
        }

        let (provider, target_model) = Self::resolve_image_target(root, brain)?;

        let resp = providers::route_image_generation(provider, &target_model, prompt).await?;

        if let (Some(pt), Some(ct)) = (resp.prompt_tokens, resp.completion_tokens) {
            let _ = pricing::register_call(root, &target_model, pt, ct);
        }

        for part in &resp.parts {
            if let ContentPart::Image { source, .. } = part {
                match source {
                    MediaSource::Base64 { data, .. } => {
                        let decoded = base64::engine::general_purpose::STANDARD
                            .decode(data)
                            .map_err(|_| {
                                UnevenError::LlmError(
                                    "Invalid base64 image payload returned by provider.".to_string(),
                                )
                            })?;
                        let full_path = root.join(&rel_cache_path);
                        if let Some(parent) = full_path.parent() {
                            fs::create_dir_all(parent)?;
                        }
                        fs::write(&full_path, decoded)?;
                        return Ok(rel_cache_path);
                    }
                    MediaSource::Url(url) => {
                        let bytes = reqwest::get(url)
                            .await
                            .map_err(|e| UnevenError::LlmError(format!("Failed to download generated image: {}", e)))?
                            .bytes()
                            .await
                            .map_err(|e| UnevenError::LlmError(format!("Failed to read generated image bytes: {}", e)))?;
                        if bytes.len() as u64 > MAX_MEDIA_BYTES {
                            return Err(UnevenError::LlmError(
                                "Generated image exceeds the 20 MB limit.".to_string(),
                            ));
                        }
                        let full_path = root.join(&rel_cache_path);
                        if let Some(parent) = full_path.parent() {
                            fs::create_dir_all(parent)?;
                        }
                        fs::write(&full_path, &bytes)?;
                        return Ok(rel_cache_path);
                    }
                    MediaSource::FileId(id) => {
                        return Ok(format!("FileId: {}", id));
                    }
                }
            }
        }

        Err(UnevenError::LlmError(
            "Model did not return an image asset. Verify your active model supports image generation."
                .to_string(),
        ))
    }
    /// Returns the persisted global image generation model `(provider, model)`, or `None` for Auto.
    pub fn get_preferred_image_model() -> Option<(String, String)> {
        let path = crate::infrastructure::utils::paths::global_bin_dir()
            .join("config")
            .join("image_model.txt");
        let raw = fs::read_to_string(path).ok()?;
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto") {
            return None;
        }
        let (prov, model) = trimmed.split_once(':')?;
        let p = prov.trim().to_lowercase();
        let m = model.trim().to_string();
        if p.is_empty() || m.is_empty() {
            None
        } else {
            Some((p, m))
        }
    }

    /// Persists the global image generation model (`"auto"` clears the override).
    pub fn set_preferred_image_model(provider: &str, model: &str) -> std::io::Result<()> {
        let dir = crate::infrastructure::utils::paths::global_bin_dir().join("config");
        let path = dir.join("image_model.txt");
        if provider.eq_ignore_ascii_case("auto") || model.eq_ignore_ascii_case("auto") {
            if path.exists() {
                fs::remove_file(path)?;
            }
            return Ok(());
        }
        if !dir.exists() {
            fs::create_dir_all(&dir)?;
        }
        fs::write(path, format!("{}:{}", provider.trim().to_lowercase(), model.trim()))
    }

    /// Resolves the provider and image-capable model for generation:
    /// 1. Explicit `routing["image"]` override in project config, if configured.
    /// 2. Global preferred image model (`image_model.txt`), if configured.
    /// 3. Active provider if it supports image generation (`gemini`, `openai`, `xai`).
    /// 4. Automatic fallback to configured Gemini, OpenAI, or xAI credentials.
    pub fn resolve_image_target(root: &Path, brain: &BrainConfig) -> Result<(Provider, String), UnevenError> {
        let cfg = crate::infrastructure::config::loader::load_config(root).ok();

        if let Some(ref c) = cfg
            && c.routing.as_ref().is_some_and(|r| r.contains_key("image"))
        {
            let img_brain = c.get_brain_for_command("image");
            let prov = Provider::from_string(&img_brain.provider)?;
            let model = Self::normalize_image_model(&img_brain.provider, &img_brain.model);
            return Ok((prov, model));
        }

        if let Some((pref_prov, pref_model)) = Self::get_preferred_image_model() {
            let prov = Provider::from_string(&pref_prov)?;
            let model = Self::normalize_image_model(&pref_prov, &pref_model);
            return Ok((prov, model));
        }

        let active_provider = brain.provider.trim().to_lowercase();
        if matches!(active_provider.as_str(), "gemini" | "openai" | "xai" | "grok") {
            let prov = Provider::from_string(&active_provider)?;
            let canonical_prov = if active_provider == "grok" { "xai" } else { active_provider.as_str() };
            let model = Self::normalize_image_model(canonical_prov, &brain.model);
            return Ok((prov, model));
        }

        let has_gemini_brain = cfg.as_ref().and_then(|c| c.brains.as_ref()).is_some_and(|bs| {
            bs.iter()
                .any(|b| b.provider.eq_ignore_ascii_case("gemini") && b.api_key.as_deref().is_some_and(|k| !k.is_empty()))
        });
        let has_gemini_env = std::env::var("GEMINI_API_KEY").is_ok_and(|k| !k.trim().is_empty())
            || std::env::var("GOOGLE_API_KEY").is_ok_and(|k| !k.trim().is_empty());

        if has_gemini_brain || has_gemini_env {
            return Ok((Provider::Gemini, "gemini-3.1-flash-image".to_string()));
        }

        let has_openai_brain = cfg.as_ref().and_then(|c| c.brains.as_ref()).is_some_and(|bs| {
            bs.iter()
                .any(|b| b.provider.eq_ignore_ascii_case("openai") && b.api_key.as_deref().is_some_and(|k| !k.is_empty()))
        });
        let has_openai_env = std::env::var("OPENAI_API_KEY").is_ok_and(|k| !k.trim().is_empty());

        if has_openai_brain || has_openai_env {
            return Ok((Provider::OpenAi, "gpt-image-2.6".to_string()));
        }

        let has_xai_brain = cfg.as_ref().and_then(|c| c.brains.as_ref()).is_some_and(|bs| {
            bs.iter()
                .any(|b| (b.provider.eq_ignore_ascii_case("xai") || b.provider.eq_ignore_ascii_case("grok"))
                    && b.api_key.as_deref().is_some_and(|k| !k.is_empty()))
        });
        let has_xai_env = std::env::var("XAI_API_KEY").is_ok_and(|k| !k.trim().is_empty());

        if has_xai_brain || has_xai_env {
            return Ok((Provider::Xai, "grok-imagine-image-2.0".to_string()));
        }

        Err(UnevenError::LlmError(
            "Image generation requires a Gemini, OpenAI, or xAI API key (or an explicit 'image' brain routing).".to_string(),
        ))
    }

    fn normalize_image_model(provider: &str, model: &str) -> String {
        let lower = model.trim().to_lowercase();
        match provider {
            "gemini" => {
                if lower.contains("image") || lower.contains("imagen") {
                    model.to_string()
                } else {
                    "gemini-3.1-flash-image".to_string()
                }
            }
            "openai" => {
                if lower.contains("image") || lower.contains("gpt-image") {
                    model.to_string()
                } else {
                    "gpt-image-2.6".to_string()
                }
            }
            "xai" | "grok" => {
                if lower.contains("image") || lower.contains("imagine") {
                    model.to_string()
                } else {
                    "grok-imagine-image-2.0".to_string()
                }
            }
            _ => model.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_sanitize_media_filename() {
        assert_eq!(sanitize_media_filename("../../evil logo.png"), "evil_logo.png");
        assert_eq!(sanitize_media_filename("banner"), "banner.png");
        assert_eq!(sanitize_media_filename("hero.webp"), "hero.webp");
    }

    #[test]
    fn test_detect_media_kind() {
        assert_eq!(
            detect_media_kind("assets/ui.png"),
            Some(MediaKind::Image { mime: "image/png" })
        );
        assert_eq!(
            detect_media_kind("voice.mp3"),
            Some(MediaKind::Audio {
                format: AudioFormat::Mp3
            })
        );
        assert!(detect_media_kind("src/main.rs").is_none());
    }

    #[tokio::test]
    async fn test_analyze_media_rejects_path_traversal() {
        let temp = tempdir().unwrap();
        let brain = BrainConfig::default();
        let res = MediaService::analyze_media(temp.path(), "../secret.png", "describe", &brain).await;
        assert!(matches!(res, Err(UnevenError::SecurityError(_))));
    }

    #[test]
    fn test_resolve_image_target_normalizes_text_models() {
        let temp = tempdir().unwrap();
        let gemini_text = BrainConfig {
            provider: "gemini".to_string(),
            model: "gemini-3.5-flash-lite".to_string(),
            ..Default::default()
        };
        let (prov, model) = MediaService::resolve_image_target(temp.path(), &gemini_text).unwrap();
        assert_eq!(prov, Provider::Gemini);
        assert_eq!(model, "gemini-3.1-flash-image");

        let openai_text = BrainConfig {
            provider: "openai".to_string(),
            model: "gpt-6.2-sol".to_string(),
            ..Default::default()
        };
        let (prov2, model2) = MediaService::resolve_image_target(temp.path(), &openai_text).unwrap();
        assert_eq!(prov2, Provider::OpenAi);
        assert_eq!(model2, "gpt-image-2.6");

        let xai_text = BrainConfig {
            provider: "xai".to_string(),
            model: "grok-4.7".to_string(),
            ..Default::default()
        };
        let (prov3, model3) = MediaService::resolve_image_target(temp.path(), &xai_text).unwrap();
        assert_eq!(prov3, Provider::Xai);
        assert_eq!(model3, "grok-imagine-image-2.0");
    }
}
