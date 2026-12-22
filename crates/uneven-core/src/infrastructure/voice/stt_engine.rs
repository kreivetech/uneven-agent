use crate::domain::{UnevenError, VoiceConfig, VoiceTranscript};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

#[cfg(feature = "voice")]
use super::audio_io::{spawn_mic_capture, write_wav_16khz_mono};
#[cfg(feature = "voice")]
use sherpa_onnx::{
    OfflineModelConfig, OfflineRecognizer, OfflineRecognizerConfig, OfflineWhisperModelConfig,
    SileroVadModelConfig, VadModelConfig, VoiceActivityDetector,
};
#[cfg(feature = "voice")]
use std::io::Read;

struct ResolvedSttPaths {
    vad_model: PathBuf,
    whisper_encoder: PathBuf,
    whisper_decoder: PathBuf,
    whisper_tokens: PathBuf,
}

fn resolve_stt_paths(models_dir: &Path) -> Result<ResolvedSttPaths, UnevenError> {
    let vad_model = models_dir.join("silero_vad.onnx");
    let whisper_dir = if models_dir.join("sherpa-onnx-whisper-base").is_dir() {
        models_dir.join("sherpa-onnx-whisper-base")
    } else {
        models_dir.to_path_buf()
    };
    let whisper_encoder = whisper_dir.join("base-encoder.int8.onnx");
    let whisper_decoder = whisper_dir.join("base-decoder.int8.onnx");
    let whisper_tokens = whisper_dir.join("base-tokens.txt");

    for path in [&vad_model, &whisper_encoder, &whisper_decoder, &whisper_tokens] {
        if !path.is_file() {
            return Err(UnevenError::ModelNotFound(format!(
                "Voice STT/VAD model file missing: {}",
                path.display()
            )));
        }
    }

    Ok(ResolvedSttPaths {
        vad_model,
        whisper_encoder,
        whisper_decoder,
        whisper_tokens,
    })
}

/// Reusable Silero VAD + Whisper Base INT8 speech-to-text engine.
pub struct VoiceSttEngine {
    #[cfg(feature = "voice")]
    vad: VoiceActivityDetector,
    #[cfg(feature = "voice")]
    recognizer: OfflineRecognizer,
    #[cfg(not(feature = "voice"))]
    _disabled: (),
}

impl VoiceSttEngine {
    /// Loads Silero VAD and Whisper Base INT8 models from `config.models_dir`.
    pub fn load(config: &VoiceConfig) -> Result<Self, UnevenError> {
        #[cfg(not(feature = "voice"))]
        {
            let _ = config;
            return Err(UnevenError::VoiceError(
                "Voice feature is disabled at compile time".to_string(),
            ));
        }

        #[cfg(feature = "voice")]
        {
            let paths = resolve_stt_paths(&config.models_dir)?;
            let vad_cfg = VadModelConfig {
                silero_vad: SileroVadModelConfig {
                    model: Some(paths.vad_model.to_string_lossy().into_owned()),
                    threshold: config.vad_threshold,
                    min_silence_duration: config.min_silence_secs,
                    min_speech_duration: config.min_speech_secs,
                    window_size: 512,
                    max_speech_duration: config.max_speech_secs,
                },
                sample_rate: 16_000,
                num_threads: 1,
                ..Default::default()
            };
            let vad = VoiceActivityDetector::create(&vad_cfg, 30.0).ok_or_else(|| {
                UnevenError::VoiceError("Failed to initialize Silero VAD".to_string())
            })?;

            let asr_cfg = OfflineRecognizerConfig {
                model_config: OfflineModelConfig {
                    whisper: OfflineWhisperModelConfig {
                        encoder: Some(paths.whisper_encoder.to_string_lossy().into_owned()),
                        decoder: Some(paths.whisper_decoder.to_string_lossy().into_owned()),
                        language: config.stt_language.clone(),
                        task: Some("transcribe".to_string()),
                        ..Default::default()
                    },
                    tokens: Some(paths.whisper_tokens.to_string_lossy().into_owned()),
                    num_threads: config.num_threads.max(1),
                    ..Default::default()
                },
                ..Default::default()
            };
            let recognizer = OfflineRecognizer::create(&asr_cfg).ok_or_else(|| {
                UnevenError::VoiceError("Failed to initialize Whisper OfflineRecognizer".to_string())
            })?;

            Ok(Self { vad, recognizer })
        }
    }

    /// Captures microphone audio until one speech segment completes (or `cancel` is set),
    /// overwrites `config.user_audio_path`, and returns the transcribed prompt text.
    pub fn listen_once(
        &self,
        config: &VoiceConfig,
        cancel: &AtomicBool,
    ) -> Result<Option<VoiceTranscript>, UnevenError> {
        #[cfg(not(feature = "voice"))]
        {
            let _ = (config, cancel);
            return Err(UnevenError::VoiceError(
                "Voice feature is disabled at compile time".to_string(),
            ));
        }

        #[cfg(feature = "voice")]
        {
            self.vad.clear();
            let mut child = spawn_mic_capture()?;
            let mut stdout = child.stdout.take().ok_or_else(|| {
                UnevenError::VoiceError("Failed to attach microphone capture stdout".to_string())
            })?;

            let mut buf = [0u8; 512 * 2];
            let mut samples = [0.0f32; 512];
            let mut result = None;

            while !cancel.load(Ordering::Relaxed) {
                if stdout.read_exact(&mut buf).is_err() {
                    break;
                }
                for (i, chunk) in buf.as_chunks::<2>().0.iter().enumerate() {
                    samples[i] = i16::from_le_bytes(*chunk) as f32 / 32768.0;
                }
                self.vad.accept_waveform(&samples);

                if let Some(seg) = self.vad.front() {
                    let seg_samples = seg.samples();
                    write_wav_16khz_mono(&config.user_audio_path, seg_samples)?;
                    let transcript = self.transcribe_samples(seg_samples)?;
                    self.vad.pop();
                    if !transcript.text.is_empty() {
                        result = Some(transcript);
                        break;
                    }
                }
            }

            let _ = child.kill();
            let _ = child.wait();
            Ok(result)
        }
    }

    /// Transcribes an in-memory 16 kHz mono PCM buffer (`[-1.0, 1.0]`).
    pub fn transcribe_samples(&self, samples_16khz: &[f32]) -> Result<VoiceTranscript, UnevenError> {
        #[cfg(not(feature = "voice"))]
        {
            let _ = samples_16khz;
            return Err(UnevenError::VoiceError(
                "Voice feature is disabled at compile time".to_string(),
            ));
        }

        #[cfg(feature = "voice")]
        {
            let t0 = Instant::now();
            let stream = self.recognizer.create_stream();
            stream.accept_waveform(16_000, samples_16khz);
            self.recognizer.decode(&stream);
            let text = stream
                .get_result()
                .map(|r| r.text.trim().to_string())
                .unwrap_or_default();

            Ok(VoiceTranscript {
                text,
                audio_secs: samples_16khz.len() as f32 / 16_000.0,
                elapsed_ms: t0.elapsed().as_millis() as u64,
            })
        }
    }
}
