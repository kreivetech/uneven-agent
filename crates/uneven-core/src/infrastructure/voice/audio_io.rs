use crate::domain::UnevenError;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::process::{Child, Command, Stdio};

/// Ensures the parent directory exists and truncates/creates a single reusable file.
pub fn open_truncated_file(path: &Path) -> Result<File, UnevenError> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)?;
    }
    Ok(OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)?)
}

/// Overwrites `path` with a 16 kHz mono 16-bit PCM WAV file from normalized `[-1.0, 1.0]` samples.
pub fn write_wav_16khz_mono(path: &Path, samples: &[f32]) -> Result<(), UnevenError> {
    let mut file = open_truncated_file(path)?;
    let sample_rate: u32 = 16_000;
    let channels: u16 = 1;
    let bits_per_sample: u16 = 16;
    let byte_rate: u32 = sample_rate * channels as u32 * (bits_per_sample as u32 / 8);
    let block_align: u16 = channels * (bits_per_sample / 8);
    let data_len: u32 = (samples.len() * 2) as u32;
    let riff_len: u32 = 36 + data_len;

    file.write_all(b"RIFF")?;
    file.write_all(&riff_len.to_le_bytes())?;
    file.write_all(b"WAVE")?;
    file.write_all(b"fmt ")?;
    file.write_all(&16u32.to_le_bytes())?;
    file.write_all(&1u16.to_le_bytes())?; // PCM
    file.write_all(&channels.to_le_bytes())?;
    file.write_all(&sample_rate.to_le_bytes())?;
    file.write_all(&byte_rate.to_le_bytes())?;
    file.write_all(&block_align.to_le_bytes())?;
    file.write_all(&bits_per_sample.to_le_bytes())?;
    file.write_all(b"data")?;
    file.write_all(&data_len.to_le_bytes())?;

    let mut pcm = Vec::with_capacity(samples.len() * 2);
    for &s in samples {
        let clamped = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
        pcm.extend_from_slice(&clamped.to_le_bytes());
    }
    file.write_all(&pcm)?;
    file.flush()?;
    Ok(())
}

/// Spawns a streaming MP3 player reading from `stdin` (`ffplay` or `mpv`), if available.
pub fn spawn_mp3_stream_player() -> Option<Child> {
    let candidates: &[(&str, &[&str])] = &[
        ("ffplay", &["-nodisp", "-autoexit", "-loglevel", "quiet", "-i", "pipe:0"]),
        ("mpv", &["--no-video", "--really-quiet", "-"]),
    ];
    for (bin, args) in candidates {
        if let Ok(child) = Command::new(bin)
            .args(*args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            return Some(child);
        }
    }
    None
}

/// Spawns a 16 kHz mono s16le microphone capture process writing raw PCM to `stdout`.
pub fn spawn_mic_capture() -> Result<Child, UnevenError> {
    let candidates: &[(&str, &[&str])] = &[
        ("pw-record", &["--rate", "16000", "--channels", "1", "--format", "s16", "-"]),
        ("parecord", &["--rate=16000", "--channels=1", "--format=s16le", "--raw"]),
        ("arecord", &["-q", "-f", "S16_LE", "-r", "16000", "-c", "1", "-t", "raw", "-"]),
    ];
    for (bin, args) in candidates {
        if let Ok(child) = Command::new(bin)
            .args(*args)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        {
            return Ok(child);
        }
    }
    Err(UnevenError::VoiceError(
        "No microphone capture tool found (expected pw-record, parecord, or arecord)".to_string(),
    ))
}
