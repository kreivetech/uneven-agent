use anyhow::{anyhow, Result};
use console::style;
use std::fs;
use std::io::Write;
use std::path::Path;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::security::laws;
use uneven_core::infrastructure::security::SafetyGuard;
use uneven_core::infrastructure::llm::inference::chat_template::{
    detect_template, apply_template,
};
use uneven_core::infrastructure::llm::{
    InferParams, init as init_llm, infer_with_params_streaming,
};

pub fn build_explain_prompt(file_path: &str, content: &str, focus: &str) -> String {
    let truncated = if content.len() > 15000 {
        format!(
            "{}\n\n[file truncated — showing first 15000 of {} chars]",
            &content[..15000],
            content.len()
        )
    } else {
        content.to_string()
    };

    let focus_section = if !focus.trim().is_empty() {
        format!("## Question\nExplain specifically: {}\n", focus.trim())
    } else {
        "## Task\nProvide a clear explanation of this file covering:\n\
         1. What it does and why it exists\n\
         2. Key functions, classes, or exports and their responsibilities\n\
         3. Notable design decisions or patterns\n\
         4. Any potential issues or areas worth noting\n"
            .to_string()
    };

    format!(
        "You are a senior software engineer explaining code to a colleague. Be clear and concise.\n\n\
         ## File: {}\n\n\
         ```\n\
         {}\n\
         ```\n\n\
         ---\n\
         {}",
        file_path, truncated, focus_section
    )
}

pub fn get_free_memory_mb() -> u64 {
    if let Ok(content) = fs::read_to_string("/proc/meminfo") {
        for line in content.lines() {
            if line.starts_with("MemAvailable:") {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 2 {
                    if let Ok(kb) = parts[1].parse::<u64>() {
                        return kb / 1024;
                    }
                }
            }
        }
    }
    1024
}

pub fn get_cpu_stats() -> Option<(u64, u64)> {
    let content = fs::read_to_string("/proc/stat").ok()?;
    let line = content.lines().next()?;
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() >= 5 {
        let user = parts[1].parse::<u64>().ok()?;
        let nice = parts[2].parse::<u64>().ok()?;
        let system = parts[3].parse::<u64>().ok()?;
        let idle = parts[4].parse::<u64>().ok()?;
        let total = user + nice + system + idle;
        Some((idle, total))
    } else {
        None
    }
}

pub async fn run(
    file_path_str: String,
    focus: Option<String>,
    provider_opt: Option<String>,
    model_opt: Option<String>,
    no_guardian: bool,
) -> Result<()> {
    // 1. Resolve path and read physical file content
    let root = loader::find_project_root(None);
    let abs_path = fs::canonicalize(Path::new(&file_path_str))
        .map_err(|e| anyhow!("Could not resolve path '{}': {}", file_path_str, e))?;
    
    let content = fs::read_to_string(&abs_path)
        .map_err(|e| anyhow!("Could not read file '{}': {}", abs_path.display(), e))?;

    let lines = content.lines().count();
    let bytes = content.len();
    let kb = (bytes as f64 / 1024.0).to_string();
    let is_truncated = bytes > 15000;

    let rel_path = abs_path.strip_prefix(&root).unwrap_or(&abs_path);
    println!(
        "{} {} ({})",
        style("✓").green().bold(),
        style(rel_path.display()).green(),
        style(format!(
            "{} lines, {:.1} KB{}",
            lines,
            kb,
            if is_truncated { ", truncated" } else { "" }
        ))
        .dim()
    );

    // 2. Safety Guard Validation
    let safety = SafetyGuard::new();
    let prompt_label = format!("Explain file: {}", rel_path.display());
    if let Err(err) = safety.validate_intent(&prompt_label) {
        println!("\n{} {}", style("⚠️ [POLÍTICA DE SEGURANÇA]:").yellow().bold(), err);
        return Ok(());
    }

    // 3. Load configuration
    let mut config = loader::load_config(&root)?;
    if let Some(ref p) = provider_opt {
        config.brain.provider = p.clone();
    }
    if let Some(ref m) = model_opt {
        config.brain.model = m.clone();
    }

    // 4. Initialize LLM
    let threads = config.brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    init_llm(&config.brain.provider, &config.brain.model, threads).await?;

    // 5. Setup Resource Guardian
    let stop_guardian = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop_guardian_clone = stop_guardian.clone();

    if !no_guardian {
        tokio::spawn(async move {
            let mut cpu_sample = get_cpu_stats();
            let mut cpu_violations = 0;

            while !stop_guardian_clone.load(std::sync::atomic::Ordering::Relaxed) {
                tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;

                // Memory check
                let free_mem = get_free_memory_mb();
                if free_mem < 200 {
                    uneven_core::infrastructure::llm::interrupt_local_inference();
                    eprintln!("\n{}", style("  Safety interrupt: Memory critically low").red().bold());
                    eprintln!("{}", style("  (Use --no-guardian to bypass resource limits)").dim());
                    std::process::exit(0);
                }

                // CPU check
                if let Some((idle1, total1)) = cpu_sample {
                    if let Some((idle2, total2)) = get_cpu_stats() {
                        let idle_diff = idle2.saturating_sub(idle1);
                        let total_diff = total2.saturating_sub(total1);
                        if total_diff > 0 {
                            let usage = (1.0 - (idle_diff as f64) / (total_diff as f64)) * 100.0;
                            if usage > 87.0 {
                                cpu_violations += 1;
                                if cpu_violations >= 3 {
                                    uneven_core::infrastructure::llm::interrupt_local_inference();
                                    eprintln!("\n{}", style("  Safety interrupt: Sustained CPU usage too high").red().bold());
                                    eprintln!("{}", style("  (Use --no-guardian to bypass resource limits)").dim());
                                    std::process::exit(0);
                                }
                            } else {
                                cpu_violations = 0;
                            }
                        }
                        cpu_sample = Some((idle2, total2));
                    }
                } else {
                    cpu_sample = get_cpu_stats();
                }
            }
        });
    } else {
        println!("{}", style("  ◈ ResourceGuardian disabled (unlimited CPU/RAM usage)").dim());
    }

    // 6. Prompt formatting
    let focus_str = focus.unwrap_or_default();
    let raw_prompt = build_explain_prompt(&rel_path.to_string_lossy(), &content, &focus_str);
    let system_instructions = laws::get_context("explain");

    let chat_template = detect_template(&config.brain.model);
    let formatted_prompt = apply_template(&chat_template, &system_instructions, &[], &raw_prompt);

    let params = InferParams {
        model: config.brain.model.clone(),
        threads,
        max_tokens: config.brain.max_tokens,
        temperature: config.brain.temperature as f64,
        repeat_penalty: 1.1,
        max_context: 4096,
        grammar: None,
        provider: Some(config.brain.provider.clone()),
        system: Some(system_instructions.clone()),
        history: None,
    };

    println!("\n{}", style("  ┌─ Explanation").dim());
    print!("  │\n  │  ");
    std::io::stdout().flush()?;

    let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(100);
    let tx_clone = tx.clone();
    let prompt_to_use = if config.brain.provider == "local" {
        formatted_prompt
    } else {
        raw_prompt
    };
    let prompt_to_use_clone = prompt_to_use.clone();
    let params_clone = InferParams {
        model: params.model.clone(),
        threads: params.threads,
        max_tokens: params.max_tokens,
        temperature: params.temperature,
        repeat_penalty: params.repeat_penalty,
        max_context: params.max_context,
        grammar: params.grammar.clone(),
        provider: params.provider.clone(),
        system: params.system.clone(),
        history: params.history.clone(),
    };

    let inference_handle = tokio::spawn(async move {
        infer_with_params_streaming(
            &prompt_to_use_clone,
            &params_clone,
            move |token| {
                let _ = tx_clone.blocking_send(token);
            }
        ).await
    });

    while let Some(token) = rx.recv().await {
        let parts: Vec<&str> = token.split('\n').collect();
        for (i, part) in parts.iter().enumerate() {
            if i > 0 {
                print!("\n  │  ");
            }
            print!("{}", style(part).color256(153));
        }
        std::io::stdout().flush()?;
    }

    // Stop guardian thread
    stop_guardian.store(true, std::sync::atomic::Ordering::Relaxed);

    let result = inference_handle.await??;
    println!("\n{}", style("  └─ Done").dim());
    println!("{}", style(format!("  [Tokens used: {}]", result.tokens_used)).dim());
    println!();

    Ok(())
}
