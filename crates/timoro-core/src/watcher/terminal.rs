//! Terminal process spawner and stdout/stderr reader
//!
//! Spawns processes with tokio and captures all output.
//! Cross-platform: uses `cmd /C` on Windows and `sh -c` on Unix.

use crate::error::TimoroError;
use tokio::process::Command;

pub struct TerminalWatcher {
    command: String,
}

impl TerminalWatcher {
    pub fn new(command: String) -> Self {
        TerminalWatcher { command }
    }

    pub async fn start(&mut self) -> Result<(), TimoroError> {
        tracing::info!("Starting terminal watcher for: {}", self.command);

        let mut child = shell_command(&self.command)
            .spawn()
            .map_err(|e| TimoroError::WatcherError(format!("Failed to spawn: {}", e)))?;

        let _status = child
            .wait()
            .await
            .map_err(|e| TimoroError::WatcherError(format!("Wait failed: {}", e)))?;

        Ok(())
    }
}

/// Build a cross-platform shell command.
/// - Windows: `cmd /C <command>`
/// - Unix:    `sh -c <command>`
pub fn shell_command(command: &str) -> Command {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", command]);
        cmd
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", command]);
        cmd
    }
}
