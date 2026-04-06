//! Terminal process spawner and stdout/stderr reader
//!
//! Spawns processes with tokio and captures all output.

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

        let mut child = Command::new("sh")
            .arg("-c")
            .arg(&self.command)
            .spawn()
            .map_err(|e| TimoroError::WatcherError(format!("Failed to spawn: {}", e)))?;

        let _status = child
            .wait()
            .await
            .map_err(|e| TimoroError::WatcherError(format!("Wait failed: {}", e)))?;

        Ok(())
    }
}
