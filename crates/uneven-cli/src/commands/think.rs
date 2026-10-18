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
use uneven_core::domain::config::BrainConfig;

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

/// Executes a single inference turn against the LLM provider.
async fn run_single_turn(
    prompt: &str,
    system_instructions: &str,
    brain: &BrainConfig,
    threads: u32,
    max_context: usize,
) -> Result<String> {
    let chat_template = detect_template(&brain.model);
    let formatted_prompt = apply_template(&chat_template, system_instructions, &[], prompt);

    let prompt_to_use = if brain.provider == "local" {
        formatted_prompt
    } else {
        prompt.to_string()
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
        system: Some(system_instructions.to_string()),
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

    match inference_handle.await {
        Ok(Ok(r)) => Ok(r.content),
        Ok(Err(e)) => Err(e.into()),
        Err(e) => Err(anyhow::anyhow!("Inference panicked: {}", e)),
    }
}

/// Main execution function for the `think` command.
/// Executes a genuine multi-turn self-reflective loop:
/// Context Resolution ➔ Turn 1: Draft ➔ Turn 2: Critic (17-point audit) ➔ Turn 3: Synthesis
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

    // 6. Setup Multi-Phase Progress Spinner
    let spinner = ProgressBar::new_spinner();
    spinner.set_style(
        ProgressStyle::default_spinner()
            .tick_strings(&["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"])
            .template("  {spinner} {msg}")
            .unwrap(),
    );
    spinner.enable_steady_tick(std::time::Duration::from_millis(100));

    let max_context = if brain.provider == "local" {
        4096
    } else {
        1000000
    };

    // 7. Context Resolution Loop (Iteratively read workspace files requested via [NEED_FILE])
    spinner.set_message("Gathering codebase context & required files...");
    let mut loaded_files = HashSet::new();
    let mut file_content_cache = HashMap::new();

    for f in &files {
        if let Some(formatted) = read_workspace_file(&root, f) {
            loaded_files.insert(f.clone());
            file_content_cache.insert(f.clone(), formatted);
        }
    }

    let mut context_resolution_attempts = 2;
    while context_resolution_attempts > 0 {
        context_resolution_attempts -= 1;

        let mut current_map = String::new();
        current_map.push_str("## CODEBASE CONTEXT\n\n");
        if file_content_cache.is_empty() {
            current_map.push_str(&initial_context);
            current_map.push('\n');
        } else {
            for content in file_content_cache.values() {
                current_map.push_str(content);
            }
        }

        let scout_prompt = format!(
            "{}\nUser Request: {}\n\nIf you need additional workspace files to design the solution, emit [NEED_FILE: path]. Otherwise output READY.",
            current_map, task
        );

        let scout_system = "You are a senior engineer scouting workspace files. Output only [NEED_FILE: path] tags or READY.";
        if let Ok(scout_resp) = run_single_turn(&scout_prompt, scout_system, &brain, threads, max_context).await {
            let needed = parse_need_file_tags(&scout_resp);
            let new_files: HashSet<String> = needed.difference(&loaded_files).cloned().collect();
            if new_files.is_empty() {
                break;
            }
            for path in new_files {
                if let Some(formatted) = read_workspace_file(&root, &path) {
                    file_content_cache.insert(path.clone(), formatted);
                }
                loaded_files.insert(path);
            }
        } else {
            break;
        }
    }

    // Build the consolidated context block for reasoning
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

    // ─────────────────────────────────────────────────────────────────────────────
    // TURN 1: Draft Proposal (Actor)
    // ─────────────────────────────────────────────────────────────────────────────
    spinner.set_message(format!(
        "{} {}",
        style("[1/3]").bold().cyan(),
        style("Drafting initial technical solution...").dim()
    ));

    let draft_system = format!(
        "{}\n\n[PHASE: DRAFTING - Produce an initial concrete solution, architecture plan, and preliminary diffs.]",
        laws::get_context("think")
    );
    let draft_prompt = format!(
        "{}\nUser Request: {}\n\nFormulate a preliminary solution plan and the necessary code changes.",
        context_block, task
    );

    let draft_response = match run_single_turn(&draft_prompt, &draft_system, &brain, threads, max_context).await {
        Ok(res) => res,
        Err(e) => {
            spinner.finish_and_clear();
            guardian.stop();
            return Err(anyhow::anyhow!("Draft phase failed: {}", e));
        }
    };

    // ─────────────────────────────────────────────────────────────────────────────
    // TURN 2: Internal Critic & 17-Point Audit (The Critic Loop)
    // ─────────────────────────────────────────────────────────────────────────────
    spinner.set_message(format!(
        "{} {}",
        style("[2/3]").bold().yellow(),
        style("Auditing against 17-point checklist (Anti-Drift, Security, DRY)...").dim()
    ));

    let critic_system = r#"
You are the uncompromising Senior Software Auditor and Pre-Flight Critic.
Your mission is to rigorously review the provided Initial Solution Draft against these 17 criteria:

1. User Logic Fidelity (Anti-Drift): Did the draft solve EXACTLY what the user requested (A)? Did it substitute with (B) or introduce unrequested scope?
2. Code Reuse & Redundancy: Are there duplicate functions, reinvented utilities, or overlapping logic?
3. Over-Engineering: Are there unnecessary abstractions, premature design patterns, or bloated classes?
4. Cyclomatic Complexity: Does every function remain <= 10? Are there deeply nested conditionals?
5. Minimal Footprint: Is this the smallest surgical change, or does it touch unrelated code/formatting?
6. Injection Vulnerabilities: Any risk of SQL, shell, path traversal (`../`), or command injection?
7. Secret Exposure: Any hardcoded credentials, tokens, or sensitive data leaks?
8. Input Sanitization: Are external parameters validated before use?
9. Timeouts & Resilience: Do network/database calls have explicit timeouts?
10. Async Non-Blocking: Is there synchronous blocking I/O inside async runtimes?
11. Race Conditions & Mutexes: Are locks acquired cleanly without deadlock risk?
12. Resource Leaks: Are files, sockets, and streams properly closed?
13. Error Handling: Are there any unchecked unwrap(), expect(), or panic!() calls?
14. Error Clarity: Are errors descriptive without leaking internals?
15. Contract Compatibility: Will this break existing public APIs or interfaces?
16. Test Integrity: Will current tests pass? Are new test cases required?
17. Askf Markdown Determinism: Is the patch format cleanly structured for surgical disk application?

Point out all defects, risks, drifts, and specific improvements needed. Be direct, technical, and constructive.
"#;

    let critic_prompt = format!(
        "### User Original Request:\n{}\n\n### Codebase Context:\n{}\n\n### Initial Solution Draft:\n{}\n\nPerform the 17-point audit and enumerate all required corrections.",
        task, context_block, draft_response
    );

    let critic_findings = match run_single_turn(&critic_prompt, critic_system, &brain, threads, max_context).await {
        Ok(res) => res,
        Err(e) => {
            spinner.finish_and_clear();
            guardian.stop();
            return Err(anyhow::anyhow!("Critic audit phase failed: {}", e));
        }
    };

    // ─────────────────────────────────────────────────────────────────────────────
    // TURN 3: Synthesis & Final Assured Patch
    // ─────────────────────────────────────────────────────────────────────────────
    spinner.set_message(format!(
        "{} {}",
        style("[3/3]").bold().green(),
        style("Synthesizing minimal-footprint patch and finalizing proposal...").dim()
    ));

    let synthesis_system = format!(
        "{}\n\n[PHASE: FINAL SYNTHESIS - Eliminate all issues flagged by the Critic. Deliver the final proposal and structured Markdown patches.]",
        laws::get_context("think")
    );

    let synthesis_prompt = format!(
        "### User Request:\n{}\n\n### Context:\n{}\n\n### Initial Draft:\n{}\n\n### Internal Critic Audit Findings:\n{}\n\n\
        Produce the FINAL, flawless response for the user in clean Markdown:\n\
        1. Brief Assessment & Intent Confirmation (mirroring the user's language).\n\
        2. Pre-Flight Assurance Summary (highlighting how Anti-Drift, Security, and DRY requirements were verified).\n\
        3. Structured File Actions (in exact Markdown format for Askf: ### File: path, Action: edit, SEARCH/REPLACE blocks).\n\
        4. Call-to-Action requesting confirmation to apply changes to disk.",
        task, context_block, draft_response, critic_findings
    );

    let final_answer = match run_single_turn(&synthesis_prompt, &synthesis_system, &brain, threads, max_context).await {
        Ok(res) => res,
        Err(e) => {
            spinner.finish_and_clear();
            guardian.stop();
            return Err(anyhow::anyhow!("Synthesis phase failed: {}", e));
        }
    };

    spinner.finish_and_clear();
    guardian.stop();

    // 8. Sanitize response with Security Guard
    let sanitized_answer = safety.sanitize_response(&final_answer);
    if sanitized_answer != final_answer {
        println!("  {}", crate::ui::rust("⚠️ [CENSORSHIP]: Potentially unsafe contents were blocked for security."));
    }

    // 9. Display the Pre-Flight Assured Proposal
    println!("\n{}", crate::ui::dim("  ┌─ Think Engine: Pre-Flight Review & Proposal (3-Turn Reflection)"));
    println!("  │  {}", crate::ui::accent(&task));
    println!("  │");
    println!("{}", crate::ui::dim("  └─ Plan & Assured Patch"));
    crate::ui::blank();

    let mut renderer = crate::ui::StreamRenderer::new();
    for line in sanitized_answer.lines() {
        renderer.push(&format!("{}\n", line));
    }
    crate::ui::blank();

    // 10. Check if there are file actions and prompt for interactive application if in standalone CLI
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
