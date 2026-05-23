use anyhow::Result;
use crate::ui::{truecolor, truecolor_bold};
use std::io::Write;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::security::laws;
use uneven_core::infrastructure::security::SafetyGuard;
use uneven_core::infrastructure::llm::inference::chat_template::{
    detect_template, apply_template,
};
use uneven_core::infrastructure::llm::{
    InferParams, init as init_llm, infer_with_params_streaming,
};
use super::context_assembler::ContextAssembler;
use super::explain::{get_free_memory_mb, get_cpu_stats};

pub async fn run(
    question: String,
    provider_opt: Option<String>,
    model_opt: Option<String>,
) -> Result<()> {
    let root = loader::find_project_root(None);
    
    // 1. Safety Guard Validation
    let safety = SafetyGuard::new();
    if let Err(err) = safety.validate_intent(&question) {
        println!("\n{} {}", truecolor_bold("⚠️ [POLÍTICA DE SEGURANÇA]:", 255, 107, 53), err);
        return Ok(());
    }

    // 2. Load configuration
    let mut config = loader::load_config(&root)?;
    if let Some(ref p) = provider_opt {
        config.brain.provider = p.clone();
    }
    if let Some(ref m) = model_opt {
        config.brain.model = m.clone();
    }

    // 3. Assemble Context
    let context = ContextAssembler::assemble(&question, &config, &root).await
        .unwrap_or_else(|_| "(No relevant context found)\n\n".to_string());

    // 4. Initialize LLM
    let threads = config.brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    init_llm(&config.brain.provider, &config.brain.model, threads).await?;

    // 5. Setup Resource Guardian (only if local provider is active)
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

    // 6. Prompt formatting
    let system_instructions = laws::get_context("ask");
    let user_content = format!("{}\nQuestion: {}", context, question);

    let chat_template = detect_template(&config.brain.model);
    let formatted_prompt = apply_template(&chat_template, &system_instructions, &[], &user_content);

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

    println!("\n{}", truecolor("  ┌─ Response", 107, 122, 150));
    print!("  │\n  │  ");
    std::io::stdout().flush()?;

    let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(100);
    let tx_clone = tx.clone();
    
    let prompt_to_use = if config.brain.provider == "local" {
        formatted_prompt
    } else {
        user_content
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
            print!("{}", truecolor(part, 232, 237, 245));
        }
        std::io::stdout().flush()?;
    }

    // Stop guardian thread
    stop_guardian.store(true, std::sync::atomic::Ordering::Relaxed);

    let result = inference_handle.await??;
    println!("\n{}", truecolor("  └─ Done", 107, 122, 150));
    println!("{}", truecolor(&format!("  [Tokens used: {}]", result.tokens_used), 107, 122, 150));
    println!();

    Ok(())
}
