use crate::infrastructure::security::SafetyGuard;
use crate::UnevenError;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CommandExecutionResult {
    pub command: String,
    pub success: bool,
    pub output: String,
    pub exit_code: Option<i32>,
}

/// Executes a safe terminal command inside the specified working directory.
/// Validates the command using `SafetyGuard::validate_command` before spawning.
pub async fn execute_safe_command(
    cmd: &str,
    working_dir: &Path,
    timeout_duration: Option<Duration>,
) -> Result<CommandExecutionResult, UnevenError> {
    let safety = SafetyGuard::new();
    safety.validate_command(cmd)?;

    let timeout = timeout_duration.unwrap_or(Duration::from_secs(120));

    let child = if cfg!(target_os = "windows") {
        tokio::process::Command::new("cmd")
            .args(["/C", cmd])
            .current_dir(working_dir)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
    } else {
        tokio::process::Command::new("sh")
            .args(["-c", cmd])
            .current_dir(working_dir)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
    };

    let child = match child {
        Ok(c) => c,
        Err(e) => {
            return Err(UnevenError::AgentError(format!(
                "Failed to spawn command '{}': {}",
                cmd, e
            )))
        }
    };

    let output_res = tokio::time::timeout(timeout, child.wait_with_output()).await;

    match output_res {
        Ok(Ok(output)) => {
            let stdout_str = String::from_utf8_lossy(&output.stdout);
            let stderr_str = String::from_utf8_lossy(&output.stderr);
            let mut combined = String::new();
            if !stdout_str.is_empty() {
                combined.push_str(&stdout_str);
            }
            if !stderr_str.is_empty() {
                if !combined.is_empty() && !combined.ends_with('\n') {
                    combined.push('\n');
                }
                combined.push_str(&stderr_str);
            }

            // Cap output to 50KB to protect memory and UI rendering
            let capped_output = if combined.len() > 50_000 {
                format!("{}...\n[Output truncated at 50KB]", &combined[..50_000])
            } else {
                combined
            };

            Ok(CommandExecutionResult {
                command: cmd.to_string(),
                success: output.status.success(),
                output: capped_output,
                exit_code: output.status.code(),
            })
        }
        Ok(Err(e)) => Err(UnevenError::AgentError(format!(
            "Failed while waiting for command '{}': {}",
            cmd, e
        ))),
        Err(_) => Err(UnevenError::Timeout(format!(
            "Command '{}' timed out after {} seconds.",
            cmd,
            timeout.as_secs()
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    async fn test_execute_safe_command_success() {
        let dir = tempdir().unwrap();
        let cmd = if cfg!(target_os = "windows") {
            "echo hello world"
        } else {
            "echo 'hello world'"
        };

        let res = execute_safe_command(cmd, dir.path(), None).await.unwrap();
        assert!(res.success);
        assert!(res.output.contains("hello world"));
    }

    #[tokio::test]
    async fn test_execute_safe_command_blocks_dangerous() {
        let dir = tempdir().unwrap();
        let res = execute_safe_command("rm -rf /", dir.path(), None).await;
        assert!(res.is_err());
    }
}
