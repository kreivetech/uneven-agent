use super::context_assembler::ContextAssembler;
use super::resource_guardian::ResourceGuardian;
use super::askf;
use anyhow::Result;
use console::style;
use indicatif::{ProgressBar, ProgressStyle};
use std::collections::{HashMap, HashSet};
use std::io::{IsTerminal, Write};
use std::path::Path;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::llm::inference::chat_template::{apply_template, detect_template};
use uneven_core::infrastructure::llm::{
    infer_with_params_streaming, init as init_llm, InferParams,
};
use uneven_core::infrastructure::security::laws;
use uneven_core::infrastructure::security::SafetyGuard;

/// Parses all [NEED_FILE: path] tags from an agent response.
pub fn parse_need_file_tags(text: &str) -> HashSet<String> {
    let mut files = HashSet::new();
    let mut start_idx = 0;
    while let Some(open_pos) = text[start_idx..].find("[NEED_FILE:") {
        let abs_open = start_idx + open_pos;
        if let Some(close_pos) = text[abs_open..].find(']') {
            let tag_content = &text[abs_open + 11..abs_open + close_pos];
            let clean_path = tag_content.trim().trim_matches('`').trim();
            if !clean_path.is_empty() {
                files.insert(clean_path.to_string());
            }
            start_idx = abs_open + close_pos + 1;
        } else {
            break;
        }
    }
    files
}

/// Reads a workspace file and formats it as a markdown code block.
fn read_workspace_file(root: &Path, rel_path: &str) -> Option<String> {
    let target = root.join(rel_path);
    if target.exists() && target.is_file() {
        if let Ok(content) = std::fs::read_to_string(&target) {
            let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("text");
            return Some(format!(
                "### File: {}\n```{}\n{}\n```\n\n",
                rel_path, ext, content
            ));
        }
    }
    None
}

/// Main execution function for the `think` command.
/// Returns the finalized Markdown plan and proposal.
pub async fn run(
    task: String,
    files: Vec<String>,
    provider_opt: Option<String>,
    model_opt: Option<String>,
) -> Result<String> {
    let root = loader::find_project_root(None);

    // 1. Safety Guard Validation (Shield)
    let safety = SafetyGuard::new();
    if let Err(err) = safety.validate_intent(&task) {
        println!(
            "\n{} {}",
            crate::ui::truecolor_bold("⚠️ [SECURITY POLICY]:", 255, 107, 53),
            err
        );
        return Ok(String::new());
    }

    // 2. Load configuration
    let config = loader::load_config(&root)?;
    let mut brain = config.get_brain_for_command("think");
    if brain.provider.is_empty() || brain.provider == "default" {
        brain = config.get_brain_for_command("ask");
    }
    if let Some(ref p) = provider_opt {
        brain.provider = p.clone();
    }
    if let Some(ref m) = model_opt {
        brain.model = m.clone();
    }

    // 3. Assemble Initial Context
    let initial_context = ContextAssembler::assemble(&task, &config, &brain, &root, Some(files.clone()), &[])
        .await
        .unwrap_or_else(|_| "(No relevant context found)\n\n".to_string());

    // 4. Initialize LLM
    let threads = brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    init_llm(&brain.provider, &brain.model, threads).await?;

    // 5. Setup Resource Guardian
    let guardian = ResourceGuardian::start(brain.provider.clone(), root.clone());

    // 6. Setup Thinking Progress Spinner
    let think_frames = [
        format!("{} {}", style("⠋").cyan(), style("Investigating codebase architecture...").dim()),
        format!("{} {}", style("⠙").cyan(), style("Evaluating user logic fidelity (anti-drift)...").dim()),
        format!("{} {}", style("⠹").cyan(), style("Auditing security, injections & credentials...").dim()),
        format!("{} {}", style("⠸").cyan(), style("Checking network timeouts & async non-blocking I/O...").dim()),
        format!("{} {}", style("⠼").cyan(), style("Verifying DRY, code reusability & complexity <= 10...").dim()),
        format!("{} {}", style("⠴").cyan(), style("Checking error handling & avoiding panics...").dim()),
        format!("{} {}", style("⠦").cyan(), style("Synthesizing minimal-footprint patch in Markdown...").dim()),
        format!("{} {}", style("⠧").cyan(), style("Structuring deterministic proposal for askf...").dim()),
    ];
    let think_frames_ref: Vec<&str> = think_frames.iter().map(|s| s.as_str()).collect();

    let spinner = ProgressBar::new_spinner();
    spinner.set_style(
        ProgressStyle::default_spinner()
            .tick_strings(&think_frames_ref)
            .template("  {spinner}")
            .unwrap(),
    );
    spinner.enable_steady_tick(std::time::Duration::from_millis(120));

    // 7. Iterative Reasoning & Context Expansion Loop
    let mut loaded_files = HashSet::new();
    let mut file_content_cache = HashMap::new();

    // Pre-populate explicitly passed files
    for f in &files {
        if let Some(formatted) = read_workspace_file(&root, f) {
            loaded_files.insert(f.clone());
            file_content_cache.insert(f.clone(), formatted);
        }
    }

    let mut attempts = 3;
    let base_system_instructions = laws::get_context("think");
    let mut final_answer = String::new();

    let max_context = if brain.provider == "local" {
        4096
    } else {
        1000000
    };

    while attempts > 0 {
        attempts -= 1;

        let mut context_block = String::new();
        context_block.push_str("## RELEVANT CONTEXT & CODEBASE MAP\n\n");
        if file_content_cache.is_empty() {
            context_block.push_str(&initial_context);
            context_block.push('\n');
        } else {
            for content in file_content_cache.values() {
                context_block.push_str(content);
            }
        }

        let user_content = format!("{}\nUser Task & Logic Goal: {}", context_block, task);

        let system_instructions = if attempts == 0 {
            format!(
                "{}\n\n[SYSTEM NOTICE: This is the final reasoning turn. Do not emit [NEED_FILE]. \
                Synthesize your final solution and structured Markdown patch now.]",
                base_system_instructions
            )
        } else {
            base_system_instructions.clone()
        };

        let chat_template = detect_template(&brain.model);
        let formatted_prompt = apply_template(&chat_template, &system_instructions, &[], &user_content);

        let prompt_to_use = if brain.provider == "local" {
            formatted_prompt
        } else {
            user_content
        };

        let params = InferParams {
            model: brain.model.clone(),
            threads,
            max_tokens: brain.max_tokens,
            temperature: brain.temperature as f64,
            repeat_penalty: 1.1,
            max_context,
            grammar: None,
            provider: Some(brain.provider.clone()),
            system: Some(system_instructions),
            history: None,
        };

        let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(100);
        let prompt_clone = prompt_to_use.clone();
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
            infer_with_params_streaming(&prompt_clone, &params_clone, move |token| {
                let _ = tx.try_send(token);
            })
            .await
        });

        let mut turn_response = String::new();
        while let Some(token) = rx.recv().await {
            turn_response.push_str(&token);
        }

        let res = match inference_handle.await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                spinner.finish_and_clear();
                guardian.stop();
                return Err(e.into());
            }
            Err(e) => {
                spinner.finish_and_clear();
                guardian.stop();
                return Err(anyhow::anyhow!("Thinking task panicked: {}", e));
            }
        };

        let needed_files = parse_need_file_tags(&res.content);
        let new_files: HashSet<String> = needed_files.difference(&loaded_files).cloned().collect();

        if new_files.is_empty() || attempts == 0 {
            final_answer = res.content;
            break;
        }

        // Load requested files into context for the next reflection turn
        for path in new_files {
            if let Some(formatted) = read_workspace_file(&root, &path) {
                file_content_cache.insert(path.clone(), formatted);
            }
            loaded_files.insert(path);
        }
    }

    spinner.finish_and_clear();
    guardian.stop();

    // 8. Sanitize response with Security Guard
    let sanitized_answer = safety.sanitize_response(&final_answer);
    if sanitized_answer != final_answer {
        println!("  {}", crate::ui::rust("⚠️ [CENSORSHIP]: Potentially unsafe contents were blocked for security."));
    }

    // 9. Display the Pre-Flight Assured Proposal
    println!("\n{}", crate::ui::dim("  ┌─ Think Engine: Pre-Flight Review & Proposal"));
    println!("  │  {}", crate::ui::accent(&task));
    println!("  │");
    println!("{}", crate::ui::dim("  └─ Plan & Assured Patch"));
    crate::ui::blank();

    let mut renderer = crate::ui::StreamRenderer::new();
    for line in sanitized_answer.lines() {
        renderer.push(&format!("{}\n", line));
    }
    crate::ui::blank();

    // 10. Check if there are file actions and prompt for interactive application if in CLI
    let session_id = uuid::Uuid::new_v4().to_string();
    if let Some(file_obj) = askf::file_object(&sanitized_answer, &session_id) {
        if !file_obj.patch.is_empty() && std::io::stdin().is_terminal() {
            print!(
                "{} {} [y/N]: ",
                crate::ui::truecolor("  ›", 100, 200, 255),
                crate::ui::truecolor_bold("Would you like to apply these changes to disk via askf?", 230, 235, 245)
            );
            let _ = std::io::stdout().flush();

            let mut input = String::new();
            if std::io::stdin().read_line(&mut input).is_ok() {
                let trimmed = input.trim().to_lowercase();
                if trimmed == "y" || trimmed == "yes" || trimmed == "s" || trimmed == "sim" {
                    println!(
                        "\n{} {}",
                        crate::ui::truecolor("  › ", 168, 200, 255),
                        crate::ui::truecolor("Applying file actions:", 107, 122, 150)
                    );
                    askf::file_action(&root, &file_obj);
                    println!("\n{}", crate::ui::dim("  └─ Changes successfully applied to disk."));
                }
            }
        }
    }

    Ok(sanitized_answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_need_file_tags() {
        let text = "I need to inspect [NEED_FILE: src/main.rs] and [NEED_FILE: crates/core/lib.rs] before deciding.";
        let tags = parse_need_file_tags(text);
        assert_eq!(tags.len(), 2);
        assert!(tags.contains("src/main.rs"));
        assert!(tags.contains("crates/core/lib.rs"));
    }

    #[test]
    fn test_parse_need_file_tags_empty() {
        let text = "Here is my final plan without any file tags.";
        let tags = parse_need_file_tags(text);
        assert!(tags.is_empty());
    }
}
