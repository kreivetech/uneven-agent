use crate::UnevenError;
use std::path::Path;
use std::time::Duration;

pub use shieldcraft::CommandExecutionResult;

/// Executes a safe terminal command inside the specified working directory
/// on a dedicated OS thread so it never blocks the caller's async workers.
/// Validates the command using `shieldcraft::execute_safe_command`.
pub async fn execute_safe_command(
    cmd: &str,
    working_dir: &Path,
    timeout_duration: Option<Duration>,
) -> Result<CommandExecutionResult, UnevenError> {
    let cmd_owned = cmd.to_string();
    let dir_owned = working_dir.to_path_buf();
    let (tx, rx) = tokio::sync::oneshot::channel();

    let spawn_res = std::thread::Builder::new()
        .name("uneven-bg-cmd".to_string())
        .spawn(move || {
            let outcome = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|e| UnevenError::AgentError(format!("Failed to init command runtime: {}", e)))
                .and_then(|rt| {
                    rt.block_on(shieldcraft::execute_safe_command(
                        &cmd_owned,
                        &dir_owned,
                        timeout_duration,
                    ))
                    .map_err(|e| match e {
                        shieldcraft::ShieldError::CommandBlocked(msg) => {
                            UnevenError::SecurityError(msg)
                        }
                        shieldcraft::ShieldError::Timeout(msg) => UnevenError::Timeout(msg),
                        other => UnevenError::AgentError(other.to_string()),
                    })
                });
            let _ = tx.send(outcome);
        });

    if let Err(e) = spawn_res {
        return Err(UnevenError::AgentError(format!(
            "Failed to spawn command thread: {}",
            e
        )));
    }

    rx.await
        .unwrap_or_else(|_| Err(UnevenError::AgentError("Command thread terminated".to_string())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    async fn test_execute_safe_command_echo() {
        let dir = tempdir().unwrap();
        let result = execute_safe_command("echo hello_world", dir.path(), None).await.unwrap();
        assert!(result.success);
        assert!(result.output.contains("hello_world"));
        assert_eq!(result.exit_code, Some(0));
    }

    #[tokio::test]
    async fn test_execute_blocked_command() {
        let dir = tempdir().unwrap();
        let result = execute_safe_command("rm -rf /", dir.path(), None).await;
        assert!(result.is_err());
        assert!(matches!(result.unwrap_err(), UnevenError::SecurityError(_)));
    }
}
