use anyhow::{Result, anyhow};
use futures::StreamExt;
use indicatif::{ProgressBar, ProgressStyle};
use std::io::Write;
use std::path::PathBuf;
use crate::ui;

#[derive(serde::Deserialize)]
struct VersionResponse {
    version: String,
}

pub fn get_target_platform(os: &str, arch: &str) -> Result<&'static str> {
    match (os, arch) {
        ("linux", "x86_64") => Ok("linux-x64"),
        ("linux", "aarch64") => Ok("linux-arm64"),
        ("macos", "aarch64") => Ok("darwin-arm64"),
        ("macos", "x86_64") => Ok("darwin-x64"),
        ("windows", "x86_64") => Ok("win32-x64"),
        _ => Err(anyhow!("Platform {}-{} is not officially supported for update", os, arch)),
    }
}

pub async fn run() -> Result<()> {
    // 1. Detect target platform key
    let target = get_target_platform(std::env::consts::OS, std::env::consts::ARCH)?;

    println!("Checking for Uneven AI updates...");

    let client = reqwest::Client::new();
    let version_res = client.get("https://edge.uneven.dev/api/version")
        .send()
        .await
        .map_err(|e| anyhow!("Failed to connect to version API: {}", e))?;

    if !version_res.status().is_success() {
        return Err(anyhow!("Version check API returned status code: {}", version_res.status()));
    }

    let data: VersionResponse = version_res.json()
        .await
        .map_err(|e| anyhow!("Failed to parse version response JSON: {}", e))?;

    let current_version = env!("CARGO_PKG_VERSION");
    let latest_version = data.version;

    if current_version == latest_version {
        ui::print_success(&format!("Uneven AI is already up to date (v{}).", current_version));
        return Ok(());
    }

    let current_exe = std::env::current_exe()
        .map_err(|e| anyhow!("Failed to determine current executable path: {}", e))?;

    // 2. Identify if companion native module exists in same folder
    let exe_dir = current_exe.parent()
        .ok_or_else(|| anyhow!("Failed to get executable directory"))?;
    
    let native_module_paths = [
        exe_dir.join("uneven-core.uneven"),
        exe_dir.join(format!("uneven-core-{}.uneven", target)),
    ];
    
    let mut native_module_to_update = None;
    for path in &native_module_paths {
        if path.exists() {
            native_module_to_update = Some(path.clone());
            break;
        }
    }

    println!("Downloading update v{} for {}...", latest_version, target);

    // 3. Download binary asset
    let bin_url = format!("https://edge.uneven.dev/api/download?target={}&asset=bin", target);
    let tmp_exe = PathBuf::from(format!("{}.tmp", current_exe.to_string_lossy()));
    download_file(&client, &bin_url, &tmp_exe, "Binary").await?;

    // 4. Download native module asset if companion exists
    let mut tmp_node_opt = None;
    if let Some(ref native_path) = native_module_to_update {
        let node_url = format!("https://edge.uneven.dev/api/download?target={}&asset=node", target);
        let tmp_node = PathBuf::from(format!("{}.tmp", native_path.to_string_lossy()));
        download_file(&client, &node_url, &tmp_node, "Native Runtime").await?;
        tmp_node_opt = Some(tmp_node);
    }

    // 5. Apply executable permissions (Unix only)
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) = std::fs::set_permissions(&tmp_exe, std::fs::Permissions::from_mode(0o755)) {
            warn_cleanup(&tmp_exe, &tmp_node_opt, &format!("Failed to set executable permissions: {}", e));
            return Err(anyhow!("Failed to set binary permissions: {}", e));
        }
        if let Some(ref tmp_n) = tmp_node_opt {
            let _ = std::fs::set_permissions(tmp_n, std::fs::Permissions::from_mode(0o755));
        }
    }

    // 6. Apply replacement atomically
    println!("Applying atomic update...");
    
    if cfg!(target_os = "windows") {
        let old_exe = PathBuf::from(format!("{}.old", current_exe.to_string_lossy()));
        if old_exe.exists() {
            let _ = std::fs::remove_file(&old_exe);
        }
        if let Err(e) = std::fs::rename(&current_exe, &old_exe) {
            warn_cleanup(&tmp_exe, &tmp_node_opt, &format!("Failed to rename running executable: {}", e));
            return Err(anyhow!("Failed to replace running binary: {}", e));
        }
        if let Err(e) = std::fs::rename(&tmp_exe, &current_exe) {
            // Rollback Windows rename
            let _ = std::fs::rename(&old_exe, &current_exe);
            warn_cleanup(&tmp_exe, &tmp_node_opt, &format!("Failed to move new executable: {}", e));
            return Err(anyhow!("Failed to apply update: {}", e));
        }
        
        if let Some(ref native_path) = native_module_to_update {
            if let Some(ref tmp_n) = tmp_node_opt {
                let old_node = PathBuf::from(format!("{}.old", native_path.to_string_lossy()));
                if old_node.exists() {
                    let _ = std::fs::remove_file(&old_node);
                }
                let _ = std::fs::rename(native_path, &old_node);
                if let Err(e) = std::fs::rename(tmp_n, native_path) {
                    let _ = std::fs::rename(&old_node, native_path);
                    ui::print_warning(&format!("Failed to replace native module: {}", e));
                }
            }
        }
    } else {
        if let Err(e) = std::fs::rename(&tmp_exe, &current_exe) {
            warn_cleanup(&tmp_exe, &tmp_node_opt, &format!("Failed to replace binary: {}", e));
            return Err(anyhow!("Failed to apply update: {}", e));
        }
        if let Some(ref native_path) = native_module_to_update {
            if let Some(ref tmp_n) = tmp_node_opt {
                if let Err(e) = std::fs::rename(tmp_n, native_path) {
                    ui::print_warning(&format!("Failed to replace native module: {}", e));
                }
            }
        }
    }

    ui::print_success(&format!("Successfully updated Uneven AI to v{}!", latest_version));
    Ok(())
}

async fn download_file(client: &reqwest::Client, url: &str, dest_path: &PathBuf, label: &str) -> Result<()> {
    let res = client.get(url).send().await
        .map_err(|e| anyhow!("Failed to download {}: {}", label, e))?;

    if !res.status().is_success() {
        return Err(anyhow!("Failed to download {}, status code: {}", label, res.status()));
    }

    let total_size = res.content_length().unwrap_or(0);

    let pb = ProgressBar::new(total_size);
    pb.set_style(
        ProgressStyle::default_bar()
            .template("{spinner:.green} [{elapsed_precise}] [{wide_bar:.cyan/blue}] {bytes}/{total_bytes} ({eta})")?
            .progress_chars("#>-")
    );
    pb.set_message(format!("Downloading {}", label));

    let mut file = std::fs::File::create(dest_path)
        .map_err(|e| anyhow!("Failed to create temporary file {}: {}", dest_path.display(), e))?;
        
    let mut stream = res.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| anyhow!("Error while downloading chunk: {}", e))?;
        file.write_all(&chunk)
            .map_err(|e| anyhow!("Error writing to temporary file: {}", e))?;
        let new_pos = std::cmp::min(pb.position() + chunk.len() as u64, total_size);
        pb.set_position(new_pos);
    }

    pb.finish_with_message(format!("Downloaded {}", label));
    Ok(())
}

fn warn_cleanup(tmp_exe: &PathBuf, tmp_node_opt: &Option<PathBuf>, err: &str) {
    ui::print_warning(err);
    let _ = std::fs::remove_file(tmp_exe);
    if let Some(ref tmp_n) = tmp_node_opt {
        let _ = std::fs::remove_file(tmp_n);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_get_target_platform() {
        assert_eq!(get_target_platform("linux", "x86_64").unwrap(), "linux-x64");
        assert_eq!(get_target_platform("linux", "aarch64").unwrap(), "linux-arm64");
        assert_eq!(get_target_platform("macos", "aarch64").unwrap(), "darwin-arm64");
        assert_eq!(get_target_platform("macos", "x86_64").unwrap(), "darwin-x64");
        assert_eq!(get_target_platform("windows", "x86_64").unwrap(), "win32-x64");
        assert!(get_target_platform("freebsd", "x86_64").is_err());
    }
}
