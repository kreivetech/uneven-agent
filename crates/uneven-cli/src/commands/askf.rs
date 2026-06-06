use anyhow::Result;
use crate::ui::truecolor;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use indicatif::{ProgressBar, ProgressStyle};
use console::style;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::security::SafetyGuard;
use uneven_core::infrastructure::knowledge::incremental_index::IncrementalIndex;
use uneven_core::infrastructure::llm::{
    InferParams, init as init_llm, infer_with_params_streaming,
};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug)]
pub struct ParsedFile {
    pub filename: String,
    pub content: String,
}

pub fn is_safe_filename(name: &str) -> bool {
    let path = Path::new(name);
    if path.is_absolute() {
        return false;
    }
    // Traverse checks
    let normalized = path.to_string_lossy().to_string();
    if normalized.starts_with("..") || normalized.contains("../") || normalized.contains(r"..\") {
        return false;
    }
    true
}

pub fn build_prompt(user_request: &str, session_id: &str) -> String {
    format!(
        "You are a coding assistant with file creation capability.\n\n\
         When the user asks you to create, generate, or write a file, respond using this EXACT format for each file:\n\n\
         FILE_{}:\n\
         <filename>\n\
         ```<language>\n\
         <file content here>\n\
         ```\n\
         END_FILE_{}\n\n\
         Rules:\n\
         - Use relative paths (e.g. index.html, src/server.ts)\n\
         - Include the full file content inside markdown code fences\n\
         - You can create multiple files — repeat the block for each\n\
         - ALWAYS put the filename in a comment on the first line inside the code block (e.g. // index.js or <!-- index.html -->)\n\
         - After all files, add a short explanation of what was created\n\
         - If no file creation is needed, answer normally\n\n\
         User request: {}",
        session_id, session_id, user_request
    )
}

pub fn parse_files_with_id(response: &str, session_id: &str) -> Vec<ParsedFile> {
    let mut files = Vec::new();
    let pattern = format!(
        r"(?i)FILE_{}:\s*(\S+)\s*\n\s*```[\w]*\n([\s\S]*?)```\s*END_FILE_{}",
        session_id, session_id
    );
    if let Ok(re) = regex::Regex::new(&pattern) {
        for cap in re.captures_iter(response) {
            let filename = cap[1].trim().to_string();
            let content = cap[2].to_string();
            if is_safe_filename(&filename) {
                files.push(ParsedFile { filename, content });
            }
        }
    }
    files
}

pub fn parse_files(response: &str) -> Vec<ParsedFile> {
    let mut files = Vec::new();
    // Regular FILE: <filename>\n```...\n```\nEND_FILE
    if let Ok(re) = regex::Regex::new(r"(?i)FILE:\s*(\S+)\n```[\w]*\n([\s\S]*?)```\s*END_FILE") {
        for cap in re.captures_iter(response) {
            let filename = cap[1].trim().to_string();
            if is_safe_filename(&filename) {
                files.push(ParsedFile { filename, content: cap[2].to_string() });
            }
        }
    }
    if !files.is_empty() {
        return files;
    }

    // Plain file: FILE: <filename>\n...\nEND_FILE
    if let Ok(re) = regex::Regex::new(r"(?i)FILE:\s*(\S+)\n([\s\S]*?)END_FILE") {
        for cap in re.captures_iter(response) {
            let filename = cap[1].trim().to_string();
            if is_safe_filename(&filename) {
                files.push(ParsedFile { filename, content: cap[2].to_string() });
            }
        }
    }
    if !files.is_empty() {
        return files;
    }

    // Code block hints: ```lang\n// path/to/file.ext\n...\n```
    if let Ok(re) = regex::Regex::new(r"```(?:\w+)?\n(?:(?://|#|<!--)\s*([\w./\-]+\.[\w]+)\s*(?:-->)?\n)([\s\S]*?)```") {
        for cap in re.captures_iter(response) {
            let filename = cap[1].trim().to_string();
            if is_safe_filename(&filename) {
                files.push(ParsedFile { filename, content: cap[2].to_string() });
            }
        }
    }
    files
}

pub async fn run(
    task: String,
    provider_opt: Option<String>,
    model_opt: Option<String>,
) -> Result<()> {
    // 0. License Verification & Rate Limiting for Free tier
    if !super::license::check_pro() {
        let count = super::license::check_and_increment_usage("askf")?;
        println!(
            "\n{}",
            crate::ui::truecolor(&format!("  ℹ Free tier: {} of 20 daily queries used.", count), 168, 200, 255)
        );
    }


    // 1. Safety Guard Validation (Shield)
    let safety = SafetyGuard::new();
    if let Err(err) = safety.validate_intent(&task) {
        println!("\n{} {}", crate::ui::truecolor_bold("⚠️ [POLÍTICA DE SEGURANÇA]:", 255, 107, 53), err);
        return Ok(());
    }

    let session_id = uuid::Uuid::new_v4().to_string()[..6].to_uppercase();

    // 2. Load config
    let root = loader::find_project_root(None);
    let config = loader::load_config(&root)?;
    let mut brain = config.get_brain_for_command("askf");
    if let Some(ref p) = provider_opt {
        brain.provider = p.clone();
    }
    if let Some(ref m) = model_opt {
        brain.model = m.clone();
    }

    // 3. Assemble Context
    let context = super::context_assembler::ContextAssembler::assemble(&task, &config, &brain, &root).await
        .unwrap_or_else(|_| "(No relevant context found)\n\n".to_string());

    // 4. Initialize LLM
    let threads = brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    init_llm(&brain.provider, &brain.model, threads).await?;

    let thinking_frames = [
        format!("{} {}", style("⠋").cyan(), style("Thinking.  ").dim()),
        format!("{} {}", style("⠙").cyan(), style("Thinking.. ").dim()),
        format!("{} {}", style("⠹").cyan(), style("Thinking...").dim()),
        format!("{} {}", style("⠸").cyan(), style("Thinking.  ").dim()),
        format!("{} {}", style("⠼").cyan(), style("Thinking.. ").dim()),
        format!("{} {}", style("⠴").cyan(), style("Thinking...").dim()),
        format!("{} {}", style("⠦").cyan(), style("Thinking.  ").dim()),
        format!("{} {}", style("⠧").cyan(), style("Thinking.. ").dim()),
        format!("{} {}", style("⠇").cyan(), style("Thinking...").dim()),
        format!("{} {}", style("⠏").cyan(), style("Thinking.  ").dim()),
    ];
    let thinking_frames_ref: Vec<&str> = thinking_frames.iter().map(|s| s.as_str()).collect();

    let spinner = ProgressBar::new_spinner();
    spinner.set_style(
        ProgressStyle::default_spinner()
            .tick_strings(&thinking_frames_ref)
            .template("  ↳ {spinner}").unwrap(),
    );
    spinner.enable_steady_tick(std::time::Duration::from_millis(80));

    let user_content = format!("{}\nUser request: {}", context, task);
    let prompt = build_prompt(&user_content, &session_id);
    let params = InferParams {
        model: brain.model.clone(),
        threads,
        max_tokens: brain.max_tokens,
        temperature: brain.temperature as f64,
        repeat_penalty: 1.1,
        max_context: 4096,
        grammar: None,
        provider: Some(brain.provider.clone()),
        system: Some(uneven_core::infrastructure::security::laws::get_context("askf")),
        history: None,
    };

    let start_time = std::time::Instant::now();
    let spinner_clone = spinner.clone();
    let first_token = Arc::new(AtomicBool::new(true));
    let first_token_clone = first_token.clone();

    let res = match infer_with_params_streaming(&prompt, &params, move |_token| {
        if first_token_clone.swap(false, Ordering::Relaxed) {
            let generating_frames = [
                format!("{} {}", style("⠋").cyan(), style("Generating files.  ").dim()),
                format!("{} {}", style("⠙").cyan(), style("Generating files.. ").dim()),
                format!("{} {}", style("⠹").cyan(), style("Generating files...").dim()),
                format!("{} {}", style("⠸").cyan(), style("Generating files.  ").dim()),
                format!("{} {}", style("⠼").cyan(), style("Generating files.. ").dim()),
                format!("{} {}", style("⠴").cyan(), style("Generating files...").dim()),
                format!("{} {}", style("⠦").cyan(), style("Generating files.  ").dim()),
                format!("{} {}", style("⠧").cyan(), style("Generating files.. ").dim()),
                format!("{} {}", style("⠇").cyan(), style("Generating files...").dim()),
                format!("{} {}", style("⠏").cyan(), style("Generating files.  ").dim()),
            ];
            let generating_frames_ref: Vec<&str> = generating_frames.iter().map(|s| s.as_str()).collect();
            spinner_clone.set_style(
                ProgressStyle::default_spinner()
                    .tick_strings(&generating_frames_ref)
                    .template("  ↳ {spinner}").unwrap(),
            );
        }
    }).await {
        Ok(r) => {
            spinner.finish_and_clear();
            r
        }
        Err(e) => {
            spinner.finish_and_clear();
            return Err(e.into());
        }
    };
    let elapsed = start_time.elapsed();
    
    // Safety Response Censorship Check
    let sanitized_answer = safety.sanitize_response(&res.content);
    let censored = sanitized_answer != res.content;
    let answer = sanitized_answer;

    let mut files = parse_files_with_id(&answer, &session_id);
    if files.is_empty() {
        files = parse_files(&answer);
    }

    if !files.is_empty() {
        println!();
        println!(
            "{} {}",
            truecolor("  › ", 168, 200, 255),
            truecolor(&format!("Requested {} file{}...", files.len(), if files.len() > 1 { "s" } else { "" }), 107, 122, 150)
        );
        println!();

        let mut overwrite_all = false;
        let mut index = IncrementalIndex::new(&root);

        for file in files {
            // Normalize path separator
            let safe_filename = file.filename.replace('\\', "/");
            let file_path = root.join(&safe_filename);

            // Double check safety
            if !file_path.starts_with(&root) {
                println!(
                    "{} {}",
                    truecolor("  ⚠ ", 255, 107, 53),
                    truecolor(&format!("Skipping unsafe path: {}", file.filename), 107, 122, 150)
                );
                continue;
            }

            let exists = file_path.exists();
            if exists && !overwrite_all {
                print!(
                    "{} {}",
                    truecolor("  ? ", 255, 107, 53),
                    truecolor(&format!("File {} exists. Overwrite? [y/n/a] ", file.filename), 107, 122, 150)
                );
                std::io::stdout().flush()?;
                
                let mut choice = String::new();
                io::stdin().read_line(&mut choice)?;
                let choice = choice.trim().to_lowercase();
                
                if choice == "a" {
                    overwrite_all = true;
                } else if choice != "y" {
                    println!("     Skipping {}", file.filename);
                    continue;
                }
            }

            if let Some(parent) = file_path.parent() {
                fs::create_dir_all(parent)?;
            }

            fs::write(&file_path, &file.content)?;

            // Index file incrementally
            let hash = IncrementalIndex::hash_buffer(file.content.as_bytes());
            if let Some(path_str) = file_path.to_str() {
                index.mark_indexed_with_hash(path_str, hash, file.content.len() as u64, Vec::new());
            }

            let size_kb = (file.content.len() as f64 / 1024.0).to_string();
            println!(
                "{} {}{}",
                truecolor("  ✓ ", 0, 255, 140),
                truecolor(&file.filename, 232, 237, 245),
                truecolor(&format!(" ({:.1} KB)", size_kb.parse::<f64>().unwrap_or(0.0)), 107, 122, 150)
            );
        }
        let _ = index.save();
        println!();

        // Strip FILE blocks and print summary
        let strip_pattern = format!(
            r"(?i)FILE_{}:\s*\S+\s*\n\s*```[\s\S]*?```\s*END_FILE_{}\n?",
            session_id, session_id
        );
        let mut explanation = answer.clone();
        if let Ok(re) = regex::Regex::new(&strip_pattern) {
            explanation = re.replace_all(&explanation, "").to_string();
        }
        
        // Strip general FILE blocks too
        if let Ok(re) = regex::Regex::new(r"(?i)FILE:\s*\S+\n```[\s\S]*?```\s*END_FILE\n?") {
            explanation = re.replace_all(&explanation, "").to_string();
        }

        let explanation = explanation.trim().to_string();
        if !explanation.is_empty() {
            println!("{} {}", truecolor("  › ", 168, 200, 255), truecolor("Summary:", 107, 122, 150));
            for line in explanation.lines() {
                println!("    {}", truecolor(line, 107, 122, 150));
            }
            println!();
        }

        if censored {
            println!("  {}", crate::ui::rust("⚠ [CENSORSHIP]: Some potentially unsafe contents in the output were blocked for security."));
        }

        let (cost, saved) = uneven_core::infrastructure::llm::pricing::calculate_cost_and_saved(
            &res.model,
            res.prompt_tokens,
            res.completion_tokens,
        );
        println!(
            "{}",
            truecolor(
                &format!(
                    "  [Tokens used: {} | Time: {} | Cost: ${:.5} | Saved: ${:.5}]",
                    res.tokens_used, format_duration(elapsed), cost, saved
                ),
                107, 122, 150
            )
        );
        println!();
    } else {
        println!("{}", truecolor("  › The LLM did not declare any files.", 107, 122, 150));
        println!("{}", truecolor("  › Try: \"create a file called index.html with a login form\"", 107, 122, 150));
        println!();
        
        if censored {
            println!("  {}", crate::ui::rust("⚠ [CENSORSHIP]: Some potentially unsafe contents in the output were blocked for security."));
        }

        let (cost, saved) = uneven_core::infrastructure::llm::pricing::calculate_cost_and_saved(
            &res.model,
            res.prompt_tokens,
            res.completion_tokens,
        );
        println!(
            "{}",
            truecolor(
                &format!(
                    "  [Tokens used: {} | Time: {} | Cost: ${:.5} | Saved: ${:.5}]",
                    res.tokens_used, format_duration(elapsed), cost, saved
                ),
                107, 122, 150
            )
        );
        println!();
    }

    Ok(())
}
fn format_duration(d: std::time::Duration) -> String {
    let secs_f = d.as_secs_f64();
    if secs_f < 1.0 {
        let ms = (secs_f * 1000.0).round() as u64;
        format!("{}ms", ms)
    } else if secs_f < 60.0 {
        let secs = secs_f.round() as u64;
        format!("{}s", secs)
    } else {
        let total_secs = secs_f.round() as u64;
        let mins = total_secs / 60;
        let secs = total_secs % 60;
        if secs == 0 {
            format!("{}m", mins)
        } else {
            format!("{}m {}s", mins, secs)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_safe_filename() {
        assert!(is_safe_filename("src/app.ts"));
        assert!(is_safe_filename("index.js"));
        assert!(is_safe_filename("Cargo.toml"));
        
        // Unsafe files should be rejected
        assert!(!is_safe_filename("/etc/passwd"));
        assert!(!is_safe_filename("../outside.ts"));
        assert!(!is_safe_filename("src/../../outside.ts"));
        assert!(!is_safe_filename(r"src\..\..\outside.ts"));
    }

    #[test]
    fn test_parse_files_with_id() {
        let response = "Some explanation before.\n\n\
                        FILE_SESSION123:\n\
                        src/index.js\n\
                        ```javascript\n\
                        console.log('hello');\n\
                        ```\n\
                        END_FILE_SESSION123\n\n\
                        Some final explanation.";
        let parsed = parse_files_with_id(response, "SESSION123");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].filename, "src/index.js");
        assert_eq!(parsed[0].content.trim(), "console.log('hello');");
    }

    #[test]
    fn test_parse_files_fallback() {
        // Fallback format 1: FILE: <name>\n```...\n```\nEND_FILE
        let response1 = "FILE: index.html\n```html\n<h1>Hello</h1>\n```\nEND_FILE";
        let parsed1 = parse_files(response1);
        assert_eq!(parsed1.len(), 1);
        assert_eq!(parsed1[0].filename, "index.html");
        assert_eq!(parsed1[0].content.trim(), "<h1>Hello</h1>");

        // Fallback format 2: FILE: <name>\n...\nEND_FILE
        let response2 = "FILE: style.css\nbody { color: red; }\nEND_FILE";
        let parsed2 = parse_files(response2);
        assert_eq!(parsed2.len(), 1);
        assert_eq!(parsed2[0].filename, "style.css");
        assert_eq!(parsed2[0].content.trim(), "body { color: red; }");

        // Fallback format 3: ```lang\n// path/to/file.ext\n...\n```
        let response3 = "```typescript\n// src/utils.ts\nexport fn add(a: number, b: number) { return a + b; }\n```";
        let parsed3 = parse_files(response3);
        assert_eq!(parsed3.len(), 1);
        assert_eq!(parsed3[0].filename, "src/utils.ts");
        assert_eq!(parsed3[0].content.trim(), "export fn add(a: number, b: number) { return a + b; }");
    }
}
