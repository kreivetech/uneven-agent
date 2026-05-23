use anyhow::Result;
use crate::ui::{truecolor, truecolor_bold};
use std::io::{self, Write};
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::security::laws;
use uneven_core::infrastructure::security::SafetyGuard;
use uneven_core::infrastructure::llm::inference::chat_template::{
    detect_template, apply_template,
};
use uneven_core::infrastructure::llm::{
    InferParams, init as init_llm, infer_with_params_streaming,
};
use super::explain::{get_free_memory_mb, get_cpu_stats};

pub const MAX_HISTORY_TURNS: usize = 10;

pub fn print_welcome(version: &str, brain: &str) {
    let inner_width = 52;
    let line1 = format!("◈  U N E V E N   A I   v{}", version);
    let line2 = "Agent: Snatchy (Senior Engineer)".to_string();
    let line3 = format!("Brain: {}", brain);
    
    let accent_color = |s: &str| truecolor(s, 168, 200, 255);
    let bright_color = |s: &str| truecolor(s, 208, 232, 255);
    let dim_color = |s: &str| truecolor(s, 107, 122, 150);

    println!();
    println!("{}", accent_color(&format!("  ╭{}╮", "─".repeat(inner_width))));
    println!("{} {} {}", accent_color("  │"), " ".repeat(inner_width), accent_color("│"));
    println!("{} {} {}", accent_color("  │  "), bright_color(&format!("{:width$}", line1, width = inner_width - 4)), accent_color("  │"));
    println!("{} {} {}", accent_color("  │  "), dim_color(&format!("{:width$}", line2, width = inner_width - 4)), accent_color("  │"));
    println!("{} {} {}", accent_color("  │  "), dim_color(&format!("{:width$}", line3, width = inner_width - 4)), accent_color("  │"));
    println!("{} {} {}", accent_color("  │"), " ".repeat(inner_width), accent_color("│"));
    println!("{}", accent_color(&format!("  ╰{}╯", "─".repeat(inner_width))));
    println!();
}

pub async fn run(
    provider_opt: Option<String>,
    model_opt: Option<String>,
) -> Result<()> {
    let root = loader::find_project_root(None);
    let mut config = loader::load_config(&root)?;
    
    if let Some(ref p) = provider_opt {
        config.brain.provider = p.clone();
    }
    if let Some(ref m) = model_opt {
        config.brain.model = m.clone();
    }

    let threads = config.brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    init_llm(&config.brain.provider, &config.brain.model, threads).await?;

    let version = "1.10.6"; // standard CLI version
    let active_brain = format!("{} / {}", config.brain.provider, config.brain.model);
    print_welcome(version, &active_brain);

    println!("\n\n\n\n");
    println!("{}", truecolor("  How can I help you today? (type \"help\" or \"exit\")", 107, 122, 150));
    println!();

    let mut history: Vec<(String, String)> = Vec::new();
    let safety = SafetyGuard::new();

    // Take over SIGINT so we exit cleanly
    let stop_guardian = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop_guardian_clone = stop_guardian.clone();

    if config.brain.provider == "local" {
        tokio::spawn(async move {
            let mut cpu_sample = get_cpu_stats();
            let mut cpu_violations = 0;

            while !stop_guardian_clone.load(std::sync::atomic::Ordering::Relaxed) {
                tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;

                // Memory check
                let free_mem = get_free_memory_mb();
                if free_mem < 200 {
                    uneven_core::infrastructure::llm::interrupt_local_inference();
                    eprintln!("\n{}", truecolor_bold("  Safety interrupt: Memory critically low", 255, 107, 53));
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
                                    eprintln!("\n{}", truecolor_bold("  Safety interrupt: Sustained CPU usage too high", 255, 107, 53));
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
    }

    loop {
        print!("{}", truecolor("  › ", 168, 200, 255));
        std::io::stdout().flush()?;

        let mut input = String::new();
        io::stdin().read_line(&mut input)?;
        let question = input.trim();

        if question.is_empty() {
            continue;
        }

        if question.to_lowercase() == "exit" || question.to_lowercase() == "quit" {
            break;
        }

        if question.to_lowercase() == "help" {
            println!("{}", truecolor("  Available commands: help, exit, quit", 107, 122, 150));
            println!();
            continue;
        }

        // Validate intent using SafetyGuard
        if let Err(err) = safety.validate_intent(question) {
            println!("\n{} {}", truecolor_bold("⚠️ [POLÍTICA DE SEGURANÇA]:", 255, 107, 53), err);
            println!();
            continue;
        }

        println!();
        println!("{}", truecolor("  ┌─ Response", 107, 122, 150));
        print!("  │\n  │  ");
        std::io::stdout().flush()?;

        let system_instructions = laws::get_context("chat");
        
        let chat_template = detect_template(&config.brain.model);
        let chat_history: Vec<uneven_core::infrastructure::llm::inference::chat_template::ChatTurn> = history.iter().map(|(r, c)| {
            uneven_core::infrastructure::llm::inference::chat_template::ChatTurn {
                role: r.clone(),
                content: c.clone(),
            }
        }).collect();
        let formatted_prompt = apply_template(&chat_template, &system_instructions, &chat_history, question);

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
            history: Some(history.clone()),
        };

        let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(100);
        let tx_clone = tx.clone();
        
        let prompt_to_use = if config.brain.provider == "local" {
            formatted_prompt
        } else {
            question.to_string()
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

        let mut answer = String::new();
        while let Some(token) = rx.recv().await {
            let parts: Vec<&str> = token.split('\n').collect();
            for (i, part) in parts.iter().enumerate() {
                if i > 0 {
                    print!("\n  │  ");
                }
                print!("{}", truecolor(part, 232, 237, 245));
            }
            std::io::stdout().flush()?;
            answer.push_str(&token);
        }

        let result = inference_handle.await??;
        
        let turn_label = history.len() / 2 + 1;
        let remaining = MAX_HISTORY_TURNS.saturating_sub(history.len() + 2);
        let hint = if remaining > 0 {
            format!("turn {} · {} turns until oldest context drops", turn_label, remaining)
        } else {
            format!("turn {} · history window full", turn_label)
        };

        println!("\n{}", truecolor(&format!("  └─ Done  {}", hint), 107, 122, 150));
        println!("{}", truecolor(&format!("  [Tokens used: {}]", result.tokens_used), 107, 122, 150));
        println!();

        history.push(("user".to_string(), question.to_string()));
        history.push(("assistant".to_string(), answer));
        if history.len() > MAX_HISTORY_TURNS {
            history.splice(0..history.len() - MAX_HISTORY_TURNS, std::iter::empty());
        }
    }

    stop_guardian.store(true, std::sync::atomic::Ordering::Relaxed);
    println!("{}", truecolor("  Goodbye.", 107, 122, 150));
    println!();

    Ok(())
}
