use crate::domain::UnevenError;
use futures::StreamExt;
use once_cell::sync::Lazy;
use std::fs;
use std::io::Write;
use std::path::Path;
use tokio::sync::Mutex;

const SILERO_VAD_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";
const WHISPER_BASE_ENCODER_URL: &str =
    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-encoder.int8.onnx";
const WHISPER_BASE_DECODER_URL: &str =
    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-decoder.int8.onnx";
const WHISPER_BASE_TOKENS_URL: &str =
    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-tokens.txt";

static DOWNLOAD_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));

fn required_model_files(models_dir: &Path) -> [(&'static str, std::path::PathBuf); 4] {
    let whisper_dir = if models_dir.join("sherpa-onnx-whisper-base").is_dir() {
        models_dir.join("sherpa-onnx-whisper-base")
    } else {
        models_dir.to_path_buf()
    };
    [
        (SILERO_VAD_URL, models_dir.join("silero_vad.onnx")),
        (WHISPER_BASE_ENCODER_URL, whisper_dir.join("base-encoder.int8.onnx")),
        (WHISPER_BASE_DECODER_URL, whisper_dir.join("base-decoder.int8.onnx")),
        (WHISPER_BASE_TOKENS_URL, whisper_dir.join("base-tokens.txt")),
    ]
}

fn is_file_ready(path: &Path) -> bool {
    path.is_file() && fs::metadata(path).is_ok_and(|m| m.len() > 0)
}

/// Ensures Silero VAD and Whisper Base INT8 files exist in `models_dir`, downloading any missing ones.
pub async fn ensure_voice_models(models_dir: &Path) -> Result<(), UnevenError> {
    let _guard = DOWNLOAD_LOCK.lock().await;
    let files = required_model_files(models_dir);
    if files.iter().all(|(_, p)| is_file_ready(p)) {
        return Ok(());
    }

    fs::create_dir_all(models_dir)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| UnevenError::VoiceError(format!("Failed to create HTTP client: {e}")))?;

    for (url, dest) in files {
        if is_file_ready(&dest) {
            continue;
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }

        let part_path = dest.with_extension("part");
        let resp = client
            .get(url)
            .send()
            .await
            .map_err(|e| UnevenError::VoiceError(format!("Failed to download voice model: {e}")))?;

        if !resp.status().is_success() {
            return Err(UnevenError::VoiceError(format!(
                "Voice model download returned HTTP {}",
                resp.status()
            )));
        }

        let mut file = fs::File::create(&part_path)?;
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| {
                UnevenError::VoiceError(format!("Error streaming voice model download: {e}"))
            })?;
            file.write_all(&bytes)?;
        }
        file.flush()?;
        drop(file);
        fs::rename(&part_path, &dest)?;
    }

    Ok(())
}
