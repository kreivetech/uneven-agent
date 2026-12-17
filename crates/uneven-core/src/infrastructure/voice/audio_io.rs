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

/// Scores candidate microphone identifiers/names so USB and headset mics take priority.
pub fn pick_preferred_mic_name(candidates: &[String]) -> Option<String> {
    let mut best: Option<(i32, &String)> = None;
    for cand in candidates {
        let lower = cand.to_lowercase();
        if lower.contains(".monitor") || lower.contains("monitor of") {
            continue;
        }
        let mut score = 0;
        if lower.contains("usb") {
            score += 40;
        }
        if lower.contains("headset") || lower.contains("headphone") || lower.contains("handsfree") {
            score += 35;
        }
        if lower.contains("bluetooth") || lower.contains("bluez") || lower.contains("airpods") {
            score += 25;
        }
        if lower.contains("pcm2902") || lower.contains("external") || lower.contains("mic") {
            score += 10;
        }
        if best.is_none_or(|(best_score, _)| score > best_score) {
            best = Some((score, cand));
        }
    }
    best.map(|(_, s)| s.clone())
}

#[cfg(target_os = "linux")]
fn detect_linux_mic_source() -> Option<String> {
    let out = Command::new("pactl")
        .args(["list", "short", "sources"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let sources: Vec<String> = text
        .lines()
        .filter_map(|line| line.split_whitespace().nth(1).map(|s| s.to_string()))
        .collect();
    let chosen = pick_preferred_mic_name(&sources)?;
    let lower = chosen.to_lowercase();
    if lower.contains("usb")
        || lower.contains("headset")
        || lower.contains("headphone")
        || lower.contains("bluetooth")
        || lower.contains("bluez")
        || lower.contains("pcm2902")
    {
        Some(chosen)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
fn detect_macos_avfoundation_audio_index() -> String {
    let Ok(out) = Command::new("ffmpeg")
        .args(["-f", "avfoundation", "-list_devices", "true", "-i", ""])
        .output()
    else {
        return "0".to_string();
    };
    let text = String::from_utf8_lossy(&out.stderr);
    let mut in_audio = false;
    let mut candidates: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        if line.contains("AVFoundation audio devices:") {
            in_audio = true;
            continue;
        }
        if in_audio
            && let Some(start) = line.find('[')
            && let Some(end) = line[start + 1..].find(']')
        {
            let idx_str = &line[start + 1..start + 1 + end];
            if idx_str.chars().all(|c| c.is_ascii_digit()) {
                let name = line[start + 1 + end + 1..].trim().to_string();
                candidates.push((idx_str.to_string(), name));
            }
        }
    }
    let names: Vec<String> = candidates.iter().map(|(_, n)| n.clone()).collect();
    if let Some(best_name) = pick_preferred_mic_name(&names)
        && let Some((idx, _)) = candidates.into_iter().find(|(_, n)| n == &best_name)
    {
        return idx;
    }
    "0".to_string()
}

#[cfg(target_os = "windows")]
fn detect_windows_dshow_audio_name() -> Option<String> {
    let out = Command::new("ffmpeg")
        .args(["-list_devices", "true", "-f", "dshow", "-i", "dummy"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stderr);
    let mut names = Vec::new();
    for line in text.lines() {
        if line.contains("(audio)")
            && let Some(q1) = line.find('"')
            && let Some(q2) = line[q1 + 1..].find('"')
        {
            names.push(line[q1 + 1..q1 + 1 + q2].to_string());
        }
    }
    pick_preferred_mic_name(&names)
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

/// Plays a completed MP3 file using OS-native playback when no streaming CLI player is installed.
pub fn play_audio_file_fallback(path: &Path) {
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("afplay")
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(abs) = fs::canonicalize(path) {
            let escaped = abs.to_string_lossy().replace('\'', "''");
            let script = format!(
                "Add-Type -AssemblyName presentationCore; \
                 $p = New-Object System.Windows.Media.MediaPlayer; \
                 $p.Open([Uri]'{escaped}'); $p.Play(); \
                 Start-Sleep -Milliseconds 300; \
                 while ($p.NaturalDuration.HasTimeSpan -and $p.Position -lt $p.NaturalDuration.TimeSpan) {{ Start-Sleep -Milliseconds 150 }}"
            );
            let _ = Command::new("powershell")
                .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = path;
    }
}

/// Spawns a 16 kHz mono s16le microphone capture process writing raw PCM to `stdout`,
/// prioritizing USB / headset microphones when detected.
pub fn spawn_mic_capture() -> Result<Child, UnevenError> {
    #[cfg(target_os = "linux")]
    {
        let preferred = detect_linux_mic_source();
        if let Some(ref src) = preferred {
            if let Ok(child) = Command::new("pw-record")
                .args(["--target", src, "--rate", "16000", "--channels", "1", "--format", "s16", "-"])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            {
                return Ok(child);
            }
            if let Ok(child) = Command::new("parecord")
                .args([&format!("--device={src}"), "--rate=16000", "--channels=1", "--format=s16le", "--raw"])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            {
                return Ok(child);
            }
        }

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
        return Err(UnevenError::VoiceError(
            "No microphone capture tool found (expected pw-record, parecord, or arecord)".to_string(),
        ));
    }

    #[cfg(target_os = "macos")]
    {
        let idx = detect_macos_avfoundation_audio_index();
        let spec = format!(":{idx}");
        if let Ok(child) = Command::new("ffmpeg")
            .args(["-f", "avfoundation", "-i", &spec, "-ar", "16000", "-ac", "1", "-f", "s16le", "-loglevel", "quiet", "pipe:1"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        {
            return Ok(child);
        }
        return Err(UnevenError::VoiceError(
            "Microphone capture on macOS requires ffmpeg with avfoundation".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(name) = detect_windows_dshow_audio_name() {
            let spec = format!("audio={name}");
            if let Ok(child) = Command::new("ffmpeg")
                .args(["-f", "dshow", "-i", &spec, "-ar", "16000", "-ac", "1", "-f", "s16le", "-loglevel", "quiet", "pipe:1"])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            {
                return Ok(child);
            }
        }
        return Err(UnevenError::VoiceError(
            "Microphone capture on Windows requires ffmpeg with DirectShow audio device".to_string(),
        ));
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        Err(UnevenError::VoiceError(
            "Microphone capture is not supported on this OS".to_string(),
        ))
    }
}
