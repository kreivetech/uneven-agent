use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Default Edge TTS voice for agent speech output (PT-BR / multilingual female).
pub const DEFAULT_TTS_VOICE: &str =
    "Microsoft Server Speech Text to Speech Voice (pt-BR, ThalitaMultilingualNeural)";

/// Configuration for the modular voice engine (TTS + STT/VAD).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceConfig {
    /// Directory where Silero VAD and Whisper ONNX models are stored.
    pub models_dir: PathBuf,
    /// Single fixed file overwritten on each agent speech response.
    pub agent_audio_path: PathBuf,
    /// Single fixed file overwritten on each captured user speech segment.
    pub user_audio_path: PathBuf,
    /// Whisper language hint (`None` enables automatic language detection).
    pub stt_language: Option<String>,
    /// Silero VAD speech probability threshold (`0.0..=1.0`).
    pub vad_threshold: f32,
    /// Minimum trailing silence (seconds) to end a spoken turn.
    pub min_silence_secs: f32,
    /// Minimum speech duration (seconds) to accept as a valid utterance.
    pub min_speech_secs: f32,
    /// Maximum single utterance duration (seconds).
    pub max_speech_secs: f32,
    /// CPU threads allocated to VAD / Whisper inference.
    pub num_threads: i32,
    /// Edge TTS voice identifier.
    pub tts_voice: String,
    /// Edge TTS speech rate adjustment in percent (e.g. `-10`).
    pub tts_rate: i32,
    /// Edge TTS pitch adjustment in Hz (e.g. `0`).
    pub tts_pitch: i32,
    /// Whether `speak_stream` should play audio immediately through the OS audio output.
    pub play_audio: bool,
    /// Automatically download missing Silero VAD and Whisper ONNX models when initializing.
    pub auto_download_models: bool,
}

impl Default for VoiceConfig {
    fn default() -> Self {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_else(|_| ".".to_string());
        Self {
            models_dir: PathBuf::from(home)
                .join(".uneven")
                .join("bin")
                .join("models")
                .join("voice"),
            agent_audio_path: PathBuf::from(".uneven").join("voice_agent.mp3"),
            user_audio_path: PathBuf::from(".uneven").join("voice_user.wav"),
            stt_language: None,
            vad_threshold: 0.5,
            min_silence_secs: 0.6,
            min_speech_secs: 0.25,
            max_speech_secs: 20.0,
            num_threads: 2,
            tts_voice: DEFAULT_TTS_VOICE.to_string(),
            tts_rate: -10,
            tts_pitch: 0,
            play_audio: true,
            auto_download_models: true,
        }
    }
}

/// Transcription result returned when capturing user speech.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceTranscript {
    /// Transcribed text ready to inject into a prompt.
    pub text: String,
    /// Duration of the captured speech segment in seconds.
    pub audio_secs: f32,
    /// Transcription wall-clock latency in milliseconds.
    pub elapsed_ms: u64,
}

/// Summary returned after synthesizing/playing an agent response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceSpeakResult {
    /// Path of the single overwritten agent audio file.
    pub audio_path: PathBuf,
    /// Total synthesized audio bytes written during this turn.
    pub total_bytes: usize,
    /// Number of sentence segments synthesized.
    pub sentences_spoken: usize,
}
