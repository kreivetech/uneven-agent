use crate::domain::{UnevenError, VoiceConfig, VoiceSpeakResult};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tokio::sync::mpsc;

#[cfg(feature = "voice")]
use super::audio_io::{open_truncated_file, spawn_mp3_stream_player};
#[cfg(feature = "voice")]
use msedge_tts::tts::{
    stream::{tokio_runtime::msedge_tts_split_async, SynthesizedResponse},
    SpeechConfig,
};
#[cfg(feature = "voice")]
use std::io::Write;

/// Extracts complete sentences from `buffer` when punctuation or newline boundaries appear.
pub fn drain_complete_sentences(buffer: &mut String, flush_all: bool) -> Vec<String> {
    let mut sentences = Vec::new();
    let mut start = 0;

    for (idx, ch) in buffer.char_indices() {
        let is_boundary = matches!(ch, '.' | '!' | '?' | '\n');
        if is_boundary {
            let end = idx + ch.len_utf8();
            let slice = clean_markdown_for_speech(&buffer[start..end]);
            if !slice.is_empty() {
                sentences.push(slice);
            }
            start = end;
        }
    }

    if start > 0 {
        buffer.drain(..start);
    }

    if flush_all {
        let tail = clean_markdown_for_speech(buffer);
        buffer.clear();
        if !tail.is_empty() {
            sentences.push(tail);
        }
    }

    sentences
}

fn clean_markdown_for_speech(input: &str) -> String {
    input
        .replace("```", " ")
        .replace(['`', '*', '#'], "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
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

        let (mut sender, mut reader) = msedge_tts_split_async()
            .await
            .map_err(|e| UnevenError::VoiceError(format!("Edge TTS connection failed: {e}")))?;

        let mut buffer = String::new();
        let mut total_bytes = 0usize;
        let mut sentences_spoken = 0usize;

        loop {
            if cancel.load(Ordering::Relaxed) {
                break;
            }

            let next_chunk = text_rx.recv().await;
            let flush_all = next_chunk.is_none();
            if let Some(delta) = next_chunk {
                buffer.push_str(&delta);
            }

            for sentence in drain_complete_sentences(&mut buffer, flush_all) {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                sender
                    .send(&sentence, &speech_cfg)
                    .await
                    .map_err(|e| UnevenError::VoiceError(format!("Edge TTS send failed: {e}")))?;
                sentences_spoken += 1;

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

            if flush_all {
                break;
            }
        }

        out_file.flush()?;
        drop(player_stdin);
        if let Some(mut child) = player {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill();
            }
            let _ = child.wait();
        }

        Ok(VoiceSpeakResult {
            audio_path: config.agent_audio_path.clone(),
            total_bytes,
            sentences_spoken,
        })
    }
}
