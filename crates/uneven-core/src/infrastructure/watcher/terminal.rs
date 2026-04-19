//! Terminal process spawner with real-time stdout/stderr capture
//!
//! Spawns processes with tokio and reads output line by line.
//! Cross-platform: `cmd /C` on Windows, `sh -c` on Unix.

use crate::UnevenError;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use std::process::Stdio;

/// A line of output from a watched process
#[derive(Debug, Clone)]
pub struct OutputLine {
    pub text:      String,
    pub is_stderr: bool,
}

pub struct TerminalWatcher {
    command: String,
}

impl TerminalWatcher {
    pub fn new(command: String) -> Self {
        TerminalWatcher { command }
    }

    /// Spawn the process and wait for it to exit (simple blocking variant).
    /// Returns the exit code; `None` if the process was killed by a signal.
    pub async fn start(&self) -> Result<Option<i32>, UnevenError> {
        tracing::info!("TerminalWatcher: spawning `{}`", self.command);

        let status = shell_command(&self.command)
            .status()
            .await
            .map_err(|e| UnevenError::WatcherError(format!("Spawn failed: {e}")))?;

        let code = status.code();
        tracing::info!("TerminalWatcher: process exited with {:?}", code);
        Ok(code)
    }

    /// Spawn the process and stream output lines to a callback.
    ///
    /// The callback receives each line and a bool indicating stderr.
    /// Runs until the process exits. Returns the exit code; `None` if killed
    /// by a signal.
    pub async fn stream_output<F>(
        &self,
        mut on_line: F,
    ) -> Result<Option<i32>, UnevenError>
    where
        F: FnMut(OutputLine),
    {
        tracing::info!("TerminalWatcher: streaming `{}`", self.command);

        let mut child: Child = shell_command(&self.command)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| UnevenError::WatcherError(format!("Spawn failed: {e}")))?;

        let stdout = child.stdout.take()
            .ok_or_else(|| UnevenError::WatcherError("stdout missing".to_string()))?;
        let stderr = child.stderr.take()
            .ok_or_else(|| UnevenError::WatcherError("stderr missing".to_string()))?;

        let (tx, mut rx) = tokio::sync::mpsc::channel::<OutputLine>(256);

        // Reader task: stdout
        let tx_out = tx.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            loop {
                match lines.next_line().await {
                    Ok(Some(line)) => { let _ = tx_out.send(OutputLine { text: line, is_stderr: false }).await; }
                    Ok(None)       => break,
                    Err(e)         => { tracing::warn!("stdout read error: {e}"); break; }
                }
            }
        });

        // Reader task: stderr
        let tx_err = tx.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            loop {
                match lines.next_line().await {
                    Ok(Some(line)) => { let _ = tx_err.send(OutputLine { text: line, is_stderr: true }).await; }
                    Ok(None)       => break,
                    Err(e)         => { tracing::warn!("stderr read error: {e}"); break; }
                }
            }
        });
        drop(tx); // drop the original sender so channel closes when both tasks finish

        // Drain lines until channel closes
        while let Some(line) = rx.recv().await {
            on_line(line);
        }

        // Wait for process
        let status = child.wait().await
            .map_err(|e| UnevenError::WatcherError(format!("Wait failed: {e}")))?;

        let code = status.code();
        tracing::info!("TerminalWatcher: exited with {:?}", code);
        Ok(code)
    }
}

/// Build a cross-platform shell command.
///   Windows → `cmd /C <command>`
///   Unix    → `sh -c <command>`
///
/// SAFETY: `command` is passed verbatim to the shell interpreter. Callers must
/// ensure the string does not contain untrusted input — shell metacharacters
/// (`;`, `|`, `$(...)`, backticks) are executed without escaping.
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
