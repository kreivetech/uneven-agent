use crate::domain::config::BrainConfig;
use crate::infrastructure::llm::pricing;
use crate::infrastructure::llm::providers::{self, Provider};
use crate::infrastructure::patch::is_safe_path;
use crate::UnevenError;
use base64::Engine as _;
use llmcraft::{AudioFormat, ContentPart, ImageDetail, MediaSource, OutputModality};
use std::fs;
use std::path::Path;

const MAX_MEDIA_BYTES: u64 = 20 * 1024 * 1024;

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

        let provider = Provider::from_string(&brain.provider)?;
        if provider == Provider::Local {
            return Err(UnevenError::LlmError(
                "Local provider does not support image generation.".to_string(),
            ));
        }

        let resp = providers::route_multimodal_inference(
            provider,
            &brain.model,
            vec![ContentPart::Text(prompt.to_string())],
            None,
            brain.max_tokens.max(1024),
            0.7,
            Some(vec![OutputModality::Image]),
        )
        .await?;

        if let (Some(pt), Some(ct)) = (resp.prompt_tokens, resp.completion_tokens) {
            let _ = pricing::register_call(root, &brain.model, pt, ct);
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
                        return Ok(format!("URL: {}", url));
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
}
