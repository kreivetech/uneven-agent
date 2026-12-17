use crate::domain::{UnevenError, VoiceConfig, VoiceSpeakResult, VoiceTranscript};
use crate::infrastructure::voice::{
    model_manager::ensure_voice_models,
    stt_engine::VoiceSttEngine,
    tts_engine::speak_text_stream,
};
use std::sync::{atomic::AtomicBool, Arc, Mutex};
use tokio::sync::mpsc;

/// Modular voice engine exposing streaming TTS and VAD+Whisper STT for CLI and IDE consumers.
pub struct VoiceEngine {
    config: VoiceConfig,
    stt: Arc<Mutex<Option<VoiceSttEngine>>>,
}

impl VoiceEngine {
    /// Creates a new `VoiceEngine` with the provided `VoiceConfig`.
    pub fn new(config: VoiceConfig) -> Self {
        Self {
            config,
            stt: Arc::new(Mutex::new(None)),
        }
    }

    /// Returns the active voice configuration.
    pub fn config(&self) -> &VoiceConfig {
        &self.config
    }

    /// Ensures Silero VAD and Whisper Base INT8 models exist locally, downloading missing files.
    pub async fn ensure_models(&self) -> Result<(), UnevenError> {
        ensure_voice_models(&self.config.models_dir).await
    }

    /// Spawns a non-blocking background task to verify/download voice models at startup.
    pub fn spawn_background_model_sync(config: VoiceConfig) {
        if !config.auto_download_models {
            return;
        }
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                if let Err(e) = ensure_voice_models(&config.models_dir).await {
                    tracing::warn!("Background voice model sync failed: {}", e);
                }
            });
        }
    }

    /// Consumes an AI text stream (`text_rx`), synthesizes speech sentence-by-sentence via Edge TTS,
    /// overwrites `config.agent_audio_path`, and plays audio if `config.play_audio` is enabled.
    pub async fn speak_stream(
        &self,
        text_rx: mpsc::Receiver<String>,
        cancel: Arc<AtomicBool>,
    ) -> Result<VoiceSpeakResult, UnevenError> {
        speak_text_stream(text_rx, &self.config, cancel).await
    }

    /// Convenience wrapper over `speak_stream` for a complete non-streaming AI response.
    pub async fn speak_text(
        &self,
        text: &str,
        cancel: Arc<AtomicBool>,
    ) -> Result<VoiceSpeakResult, UnevenError> {
        let (tx, rx) = mpsc::channel(1);
        let _ = tx.send(text.to_string()).await;
        drop(tx);
        self.speak_stream(rx, cancel).await
    }

    /// Captures user microphone audio via Silero VAD until speech ends, overwrites
    /// `config.user_audio_path`, and returns the Whisper transcription ready for prompt injection.
    pub async fn listen_prompt(
        &self,
        cancel: Arc<AtomicBool>,
    ) -> Result<Option<VoiceTranscript>, UnevenError> {
        if self.config.auto_download_models {
            ensure_voice_models(&self.config.models_dir).await?;
        }
        let stt_slot = self.stt.clone();
        let config = self.config.clone();

        tokio::task::spawn_blocking(move || {
            let mut guard = stt_slot.lock().map_err(|_| {
                UnevenError::VoiceError("Voice STT engine lock poisoned".to_string())
            })?;
            if guard.is_none() {
                *guard = Some(VoiceSttEngine::load(&config)?);
            }
            guard
                .as_ref()
                .expect("STT engine initialized")
                .listen_once(&config, &cancel)
        })
        .await
        .map_err(|e| UnevenError::VoiceError(format!("Voice listen task failed: {e}")))?
    }

    /// Transcribes an already-captured 16 kHz mono PCM buffer (`[-1.0, 1.0]`).
    pub async fn transcribe_samples(
        &self,
        samples_16khz: Vec<f32>,
    ) -> Result<VoiceTranscript, UnevenError> {
        if self.config.auto_download_models {
            ensure_voice_models(&self.config.models_dir).await?;
        }
        let stt_slot = self.stt.clone();
        let config = self.config.clone();

        tokio::task::spawn_blocking(move || {
            let mut guard = stt_slot.lock().map_err(|_| {
                UnevenError::VoiceError("Voice STT engine lock poisoned".to_string())
            })?;
            if guard.is_none() {
                *guard = Some(VoiceSttEngine::load(&config)?);
            }
            guard
                .as_ref()
                .expect("STT engine initialized")
                .transcribe_samples(&samples_16khz)
        })
        .await
        .map_err(|e| UnevenError::VoiceError(format!("Voice transcribe task failed: {e}")))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::infrastructure::voice::audio_io::pick_preferred_mic_name;
    use crate::infrastructure::voice::tts_engine::split_tts_chunks;

    #[test]
    fn voice_config_defaults_to_auto_language_and_single_files() {
        let cfg = VoiceConfig::default();
        assert!(cfg.stt_language.is_none());
        assert!(cfg.agent_audio_path.ends_with("voice_agent.mp3"));
        assert!(cfg.user_audio_path.ends_with("voice_user.wav"));
        assert_eq!(cfg.tts_rate, 15);
    }

    #[test]
    fn tts_chunker_sends_normal_response_as_single_chunk_and_splits_oversized() {
        let single = split_tts_chunks("**Olá** mundo! 1. Item um.", 3000);
        assert_eq!(single, vec!["Olá mundo! 1. Item um."]);

        let long = "palavra ".repeat(500);
        let parts = split_tts_chunks(&long, 3000);
        assert!(parts.len() >= 2);
        assert!(parts.iter().all(|p| p.chars().count() <= 3000));
    }

    #[test]
    fn preferred_mic_picker_prioritizes_usb_and_headset_over_monitors() {
        let sources = vec![
            "alsa_output.pci-0000_00_1b.0.analog-stereo.monitor".to_string(),
            "alsa_input.pci-0000_00_1b.0.analog-stereo".to_string(),
            "alsa_input.usb-08bb_USB_Audio_CODEC-00.mono-fallback".to_string(),
        ];
        assert_eq!(
            pick_preferred_mic_name(&sources).as_deref(),
            Some("alsa_input.usb-08bb_USB_Audio_CODEC-00.mono-fallback")
        );
    }
}
