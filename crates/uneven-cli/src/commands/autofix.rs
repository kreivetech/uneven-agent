use anyhow::Result;
use console::style;
use std::fs;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::time::sleep;

use uneven_core::domain::event::EventType;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::watcher::WatcherSession;
use uneven_core::infrastructure::utils::process_lock::is_process_alive;
use crate::commands::license;

pub async fn run(off: bool, provider: Option<String>, model: Option<String>) -> Result<()> {
    license::require_pro()?;

    let root = loader::find_project_root(None);
    let pid_file = uneven_core::infrastructure::utils::paths::project_pid_file(&root, "autofix");
    let tokens_file = uneven_core::infrastructure::utils::paths::project_cache_dir(&root).join("autofix_tokens.txt");

    if off {
        if pid_file.exists() {
            let pid_str = fs::read_to_string(&pid_file)?
                .trim()
                .to_string();
            
            if let Ok(pid) = pid_str.parse::<u32>() {
                // Terminate process
                #[cfg(unix)]
                {
                    unsafe {
                        libc::kill(pid as i32, libc::SIGINT);
                    }
                }
                #[cfg(not(unix))]
                {
                    let _ = std::process::Command::new("taskkill")
                        .args(["/PID", &pid_str, "/F"])
                        .status();
                }

                // Wait up to 2 seconds for tokens file
                let mut tokens = "0".to_string();
                for _ in 0..20 {
                    sleep(Duration::from_millis(100)).await;
                    if tokens_file.exists() {
                        if let Ok(content) = fs::read_to_string(&tokens_file) {
                            tokens = content.trim().to_string();
                            break;
                        }
                    }
                }

                println!(
                    "{} Proactive autofix service (PID {}) stopped.",
                    style("✓").green().bold(),
                    pid
                );

                if let Ok(t) = tokens.parse::<u32>() {
                    if t > 0 {
                        println!("{}", style(format!("  [Total tokens used by autofix: {}]", t)).dim());
                    }
                }

                let _ = fs::remove_file(&tokens_file);
            }
            let _ = fs::remove_file(&pid_file);
        } else {
            println!("{}", style("⚠ No active autofix service found.").yellow());
        }
        return Ok(());
    }

    // Check if already running
    if pid_file.exists() {
        if let Ok(existing_pid_str) = fs::read_to_string(&pid_file) {
            if let Ok(pid) = existing_pid_str.trim().parse::<u32>() {
                if is_process_alive(pid) {
                    println!(
                        "{} Proactive autofix service is already running (PID {}).",
                        style("⚠").yellow().bold(),
                        pid
                    );
                    println!("{}", style("  To stop it, run: uneven autofix --off").dim());
                    return Ok(());
                } else {
                    // Stale pid file
                    let _ = fs::remove_file(&pid_file);
                }
            }
        }
    }

    let mut config = loader::load_config(&root)?;
    if let Some(p) = provider {
        config.brain.provider = p;
    }
    if let Some(m) = model {
        config.brain.model = m;
    }

    // Ensure proactive watch is active
    if config.proactive.is_none() {
        config.proactive = Some(uneven_core::domain::ProactiveConfig {
            enabled: Some(true),
            auto_fix: Some(true),
            confirm_before_fix: Some(false),
            ..Default::default()
        });
    } else if let Some(ref mut p) = config.proactive {
        p.enabled = Some(true);
    }

    let confirm_before_fix = config.proactive.as_ref()
        .and_then(|p| p.confirm_before_fix)
        .unwrap_or(false)
        || config.watch.as_ref()
            .and_then(|w| w.confirm_before_fix)
            .unwrap_or(false);

    let is_background_child = std::env::var("UNEVEN_AUTOFIX_BACKGROUND").unwrap_or_default() == "true";

    if !confirm_before_fix && !is_background_child {
        // Parent process - daemonize!
        println!(
            "{} Proactive autofix service active  brain: {}/{}",
            style("✓").green().bold(),
            config.brain.provider,
            config.brain.model
        );
        let obs_dirs = config.proactive.as_ref()
            .and_then(|p| p.dirs.clone())
            .unwrap_or_else(|| vec!["project root".to_string()]);
        println!("{}", style(format!("  Observing: {}", obs_dirs.join(", "))).dim());
        println!("{}", style("  Press Ctrl+C to stop or run \"uneven autofix --off\"\n").dim());

        let exe = std::env::current_exe()?;
        let args: Vec<String> = std::env::args().collect();

        let mut cmd = std::process::Command::new(exe);
        if args.len() > 1 {
            cmd.args(&args[1..]);
        }
        cmd.env("UNEVEN_AUTOFIX_BACKGROUND", "true");
        cmd.stdin(std::process::Stdio::null());
        cmd.stdout(std::process::Stdio::null());
        cmd.stderr(std::process::Stdio::null());

        #[cfg(unix)]
        unsafe {
            use std::os::unix::process::CommandExt;
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }

        let child = cmd.spawn()?;
        let child_pid = child.id();

        // Write PID file for the child
        if let Some(parent) = pid_file.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&pid_file, child_pid.to_string())?;

        // Exit parent immediately
        std::process::exit(0);
    }

    // Child process or foreground interactive mode
    if let Some(parent) = pid_file.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&pid_file, std::process::id().to_string())?;

    if let Some(parent) = tokens_file.parent() {
        fs::create_dir_all(parent)?;
    }

    let (tx, mut rx) = mpsc::unbounded_channel();
    
    // Set watch configuration to empty terminals (proactive-only mode)
    if config.watch.is_none() {
        config.watch = Some(uneven_core::domain::WatchConfig {
            terminals: Some(vec![]),
            auto_fix: Some(true),
            confirm_before_fix: Some(confirm_before_fix),
            ..Default::default()
        });
    } else if let Some(ref mut w) = config.watch {
        w.terminals = Some(vec![]);
        w.auto_fix = Some(true);
        w.confirm_before_fix = Some(confirm_before_fix);
    }

    let mut session = WatcherSession::new(config.clone(), root.clone(), tx);
    session.start().await?;

    let mut total_tokens = 0;

    let event_loop = async {
        while let Some(event) = rx.recv().await {
            match event.r#type {
                EventType::BrainReady if !is_background_child => {
                    println!(
                        "{} Proactive autofix service active  brain: {}/{}",
                        style("✓").green().bold(),
                        config.brain.provider,
                        config.brain.model
                    );
                    let obs_dirs = config.proactive.as_ref()
                        .and_then(|p| p.dirs.clone())
                        .unwrap_or_else(|| vec!["project root".to_string()]);
                    println!("{}", style(format!("  Observing: {}", obs_dirs.join(", "))).dim());
                    println!("{}", style("  Press Ctrl+C to stop or run \"uneven-ai autofix --off\"\n").dim());
                }
                EventType::FileChanged if !is_background_child => {
                    if let Some(path) = event.data.get("path").and_then(|p| p.as_str()) {
                        let name = std::path::Path::new(path)
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or(path);
                        println!("  ~ {} saved", style(name).dim());
                    }
                }
                EventType::FixApplied => {
                    total_tokens += 500; // Mock tokens used per fix
                    if !is_background_child {
                        let suggestion = event.data.get("suggestion");
                        let file = suggestion.and_then(|s| s.get("file")).and_then(|f| f.as_str()).unwrap_or("");
                        let name = std::path::Path::new(file)
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or(file);
                        let explanation = suggestion.and_then(|s| s.get("explanation")).and_then(|e| e.as_str()).unwrap_or("");
                        println!(
                            "  {} Auto-fixed {}: {}",
                            style("✓").color256(48).bold(),
                            name,
                            explanation
                        );
                    }
                }
                _ => {}
            }
        }
        Ok::<(), anyhow::Error>(())
    };

    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = event_loop => {}
    }

    // Save tokens used before exit
    let _ = fs::write(&tokens_file, total_tokens.to_string());

    if !is_background_child && total_tokens > 0 {
        println!("{}", style(format!("\n  [Total tokens used in autofix session: {}]", total_tokens)).dim());
    }

    session.stop().await?;
    let _ = fs::remove_file(&pid_file);

    Ok(())
}
