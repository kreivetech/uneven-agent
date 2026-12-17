use crate::domain::{UnevenError, VoiceConfig, VoiceSpeakResult};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tokio::sync::mpsc;

#[cfg(feature = "voice")]
use super::audio_io::{open_truncated_file, play_audio_file_fallback, spawn_mp3_stream_player};
#[cfg(feature = "voice")]
use msedge_tts::tts::{
    stream::{tokio_runtime::msedge_tts_split_async, SynthesizedResponse},
    SpeechConfig,
};
#[cfg(feature = "voice")]
use std::io::Write;

const MAX_TTS_CHARS_PER_CALL: usize = 3000;

/// Cleans markdown markers so TTS reads natural prose without symbols.
pub fn clean_markdown_for_speech(input: &str) -> String {
    input
        .replace("```", " ")
        .replace(['`', '*', '#'], "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Splits cleaned text only when it exceeds `max_chars` (Edge TTS payload limit).
pub fn split_tts_chunks(input: &str, max_chars: usize) -> Vec<String> {
    let cleaned = clean_markdown_for_speech(input);
    if cleaned.is_empty() {
        return Vec::new();
    }
    if cleaned.chars().count() <= max_chars {
        return vec![cleaned];
    }

    let mut chunks = Vec::new();
    let mut remaining = cleaned.as_str();
    while !remaining.is_empty() {
        if remaining.chars().count() <= max_chars {
            chunks.push(remaining.to_string());
            break;
        }
        let byte_limit = remaining
            .char_indices()
            .nth(max_chars)
            .map(|(i, _)| i)
            .unwrap_or(remaining.len());
        let slice = &remaining[..byte_limit];
        let split_at = slice
            .rfind(['.', '!', '?', ' '])
            .filter(|&pos| pos > 0)
            .map(|pos| pos + slice[pos..].chars().next().map_or(1, char::len_utf8))
            .unwrap_or(byte_limit);
        let piece = remaining[..split_at].trim();
        if !piece.is_empty() {
            chunks.push(piece.to_string());
        }
        remaining = remaining[split_at..].trim_start();
    }
    chunks
}

/// Streams LLM text deltas into Edge TTS, overwrites `config.agent_audio_path`, and plays audio.
pub async fn speak_text_stream(
    mut text_rx: mpsc::Receiver<String>,
    config: &VoiceConfig,
    cancel: Arc<AtomicBool>,
) -> Result<VoiceSpeakResult, UnevenError> {
    #[cfg(not(feature = "voice"))]
    {
        let _ = (&mut text_rx, config, cancel);
        return Err(UnevenError::VoiceError(
            "Voice feature is disabled at compile time".to_string(),
        ));
    }

    #[cfg(feature = "voice")]
    {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let mut out_file = open_truncated_file(&config.agent_audio_path)?;
        let mut player = if config.play_audio {
            spawn_mp3_stream_player()
        } else {
            None
        };
        let mut player_stdin = player.as_mut().and_then(|p| p.stdin.take());

        let speech_cfg = SpeechConfig {
            voice_name: config.tts_voice.clone(),
            audio_format: "audio-24khz-48kbitrate-mono-mp3".to_string(),
            pitch: config.tts_pitch,
            rate: config.tts_rate,
            volume: 0,
        };

        let mut full_text = String::new();
        while let Some(delta) = text_rx.recv().await {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            full_text.push_str(&delta);
        }

        let chunks = split_tts_chunks(&full_text, MAX_TTS_CHARS_PER_CALL);
        let mut total_bytes = 0usize;
        let mut chunks_spoken = 0usize;

        for chunk_text in chunks {
            if cancel.load(Ordering::Relaxed) {
                break;
            }

            let (mut sender, mut reader) = msedge_tts_split_async()
                .await
                .map_err(|e| UnevenError::VoiceError(format!("Edge TTS connection failed: {e}")))?;

            sender
                .send(&chunk_text, &speech_cfg)
                .await
                .map_err(|e| UnevenError::VoiceError(format!("Edge TTS send failed: {e}")))?;
            chunks_spoken += 1;

            while reader.can_read().await {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                match reader.read().await {
                    Ok(Some(SynthesizedResponse::AudioBytes(bytes))) => {
                        total_bytes += bytes.len();
                        out_file.write_all(&bytes)?;
                        if let Some(stdin) = player_stdin.as_mut() {
                            let _ = stdin.write_all(&bytes);
                        }
                    }
                    Ok(Some(SynthesizedResponse::AudioMetadata(_))) | Ok(None) => {}
                    Err(e) => {
                        return Err(UnevenError::VoiceError(format!(
                            "Edge TTS stream read failed: {e}"
                        )));
                    }
                }
            }
        }

        out_file.flush()?;
        drop(player_stdin);
        if let Some(mut child) = player {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill();
            }
            let _ = child.wait();
        } else if config.play_audio && !cancel.load(Ordering::Relaxed) && total_bytes > 0 {
            play_audio_file_fallback(&config.agent_audio_path);
        }

        Ok(VoiceSpeakResult {
            audio_path: config.agent_audio_path.clone(),
            total_bytes,
            sentences_spoken: chunks_spoken,
        })
    }
}
