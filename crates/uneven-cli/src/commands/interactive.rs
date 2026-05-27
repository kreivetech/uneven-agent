use anyhow::Result;
use console::style;
use std::fs;
use std::io::Write;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::security::laws;
use uneven_core::infrastructure::security::SafetyGuard;
use uneven_core::infrastructure::llm::inference::chat_template::{
    detect_template, apply_template,
};
use uneven_core::infrastructure::llm::{
    InferParams, init as init_llm, infer_with_params_streaming,
};
use uneven_core::infrastructure::knowledge::scanner::ProjectScanner;
use uneven_core::UnevenConfig;
use crate::ui::{self, truecolor, truecolor_bold};
use super::explain;
use super::docs;
use super::askf;
use super::context_assembler::ContextAssembler;

const SYSTEM: &str = "You are the interactive shell assistant for Uneven AI, a developer tool.
The user types free-form messages (any language). You must:
  1. Understand their intent.
  2. Reply conversationally in the same language they used.
  3. Return ONLY a valid JSON object — no markdown, no extra text.

Available commands:
  index              — learn/index the codebase
  scan               — check for vulnerabilities and malware
  watch              — monitor errors and fix them automatically
  explain <file>     — explain a file in plain English
  review             — review the latest commit (optional: --commit <hash>, --from <ref>, --staged)
  docs <file>        — generate Markdown documentation for a file
  askf <task>        — create or edit files for the described task (runs in background)
  ask <question>     — ask a question about the project (uses RAG over the indexed codebase)
  log                — show Uneven activity history
  undo               — revert the last fix applied by Uneven
  help               — list available commands
  exit               — leave the interactive shell
  none               — no command needed; just reply conversationally

JSON schema (respond ONLY with this, no markdown fences):
{
  \"command\": \"<one of the commands above>\",
  \"args\": [\"<arg1>\", \"<arg2>\"],
  \"message\": \"<your conversational reply in the user's language>\"
}

Rules:
- args is always an array of strings (empty [] when the command takes no arguments).
- For askf: args[0] is the full task description in English, concise and clear.
- For explain/docs: args[0] is the file path extracted from the user's message.
- For review: args may contain \"--commit <hash>\", \"--from <ref>\", or \"--staged\".
- For ask: args[0] is the user's question verbatim.
- For none: args is [].
- Never invent file paths or commit hashes — only use what the user provided.";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct BrainTurn {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ShellAction {
    Index,
    Scan,
    Watch,
    Ask,
    Askf,
    Explain,
    Review,
    Docs,
    Log,
    Undo,
    Help,
    Exit,
    None,
    Unknown,
}

static SUBPROCESS_RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Debug, Clone)]
pub struct ClassifiedIntent {
    pub action: ShellAction,
    pub file: Option<String>,
    pub task: Option<String>,
    pub question: Option<String>,
    pub commit: Option<String>,
    pub from: Option<String>,
    pub staged: bool,
    pub confidence: String,
}

#[derive(serde::Deserialize, Debug)]
struct BrainResponse {
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    message: String,
}

fn tokenize_shell_input(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_double_quotes = false;
    let mut in_single_quotes = false;
    let mut escaped = false;

    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if escaped {
            current.push(c);
            escaped = false;
        } else if c == '\\' {
            escaped = true;
        } else if c == '"' && !in_single_quotes {
            in_double_quotes = !in_double_quotes;
        } else if c == '\'' && !in_double_quotes {
            in_single_quotes = !in_single_quotes;
        } else if c.is_whitespace() && !in_double_quotes && !in_single_quotes {
            if !current.is_empty() {
                tokens.push(current.clone());
                current.clear();
            }
        } else {
            current.push(c);
        }
        i += 1;
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn parse_analyze_input(input_after_analyze: &str) -> Vec<String> {
    let raw_tokens = tokenize_shell_input(input_after_analyze);
    let mut args = vec!["analyze".to_string()];
    let mut prompt_words = Vec::new();
    
    let mut i = 0;
    while i < raw_tokens.len() {
        let token = &raw_tokens[i];
        if token == "--db" || token == "--report" || token == "--theme" || token == "--provider" || token == "--model" || token == "--prompt" {
            // Flag with argument
            args.push(token.clone());
            if i + 1 < raw_tokens.len() {
                args.push(raw_tokens[i + 1].clone());
                i += 2;
            } else {
                i += 1;
            }
        } else if token == "--package-exe" || token == "--clear-cache" {
            // Flag without argument
            args.push(token.clone());
            i += 1;
        } else {
            // Word belonging to the prompt
            prompt_words.push(token.clone());
            i += 1;
        }
    }
    
    if !prompt_words.is_empty() {
        let prompt_str = prompt_words.join(" ");
        args.push("--prompt".to_string());
        args.push(prompt_str);
    }
    
    args
}

fn extract_file_path(input: &str) -> Option<String> {
    let re = regex::Regex::new(
        r"^(\.{1,2}/)?([\w.-]+/)*[\w.-]+\.[\w]{1,6}$"
    ).ok()?;
    
    for word in input.split_whitespace() {
        let clean_word = word.trim_matches(|c| c == '?' || c == '!' || c == ',' || c == '.' || c == ';');
        if re.is_match(clean_word) {
            return Some(clean_word.to_string());
        }
    }
    None
}

const QUESTION_STARTERS: &[&str] = &[
    "what ", "how ", "why ", "when ", "where ", "who ", "which ", "is ", "are ", "does ",
    "do ", "can ", "could ", "should ", "would ", "will ",
    "o que ", "como ", "por que ", "porque ", "quando ", "onde ", "quem ", "qual ", "quais ",
    "é ", "são ", "será ", "existe ", "tem ", "há ",
    "qué ", "cómo ", "por qué ", "cuándo ", "dónde ", "quién ", "cuál ",
];

fn looks_like_question(low: &str, raw: &str) -> bool {
    if raw.trim().ends_with('?') {
        return true;
    }
    QUESTION_STARTERS.iter().any(|&s| low.starts_with(s))
}

fn has_any(low: &str, words: &[&str]) -> bool {
    words.iter().any(|&w| {
        if let Ok(re) = regex::Regex::new(&format!(r"\b{}\b", regex::escape(w))) {
            re.is_match(low)
        } else {
            false
        }
    })
}

pub fn classify_intent(raw: &str) -> ClassifiedIntent {
    let input = raw.trim();
    let low = input.to_lowercase();
    let first = low.split_whitespace().next().unwrap_or("").to_string();

    let mut intent = ClassifiedIntent {
        action: ShellAction::Unknown,
        file: None,
        task: None,
        question: None,
        commit: None,
        from: None,
        staged: false,
        confidence: "low".to_string(),
    };

    if has_any(&low, &["exit", "quit", "bye"]) {
        intent.action = ShellAction::Exit;
        intent.confidence = "high".to_string();
        return intent;
    }
    if has_any(&low, &["help"]) {
        intent.action = ShellAction::Help;
        intent.confidence = "high".to_string();
        return intent;
    }
    if let Ok(re) = regex::Regex::new(r"\blog\b") {
        if re.is_match(&low) {
            intent.action = ShellAction::Log;
            intent.confidence = "high".to_string();
            return intent;
        }
    }
    if has_any(&low, &["undo"]) {
        intent.action = ShellAction::Undo;
        intent.confidence = "high".to_string();
        return intent;
    }

    if first == "index" {
        intent.action = ShellAction::Index;
        intent.confidence = "high".to_string();
        return intent;
    }
    if first == "scan" {
        intent.action = ShellAction::Scan;
        intent.confidence = "high".to_string();
        return intent;
    }
    if first == "watch" {
        intent.action = ShellAction::Watch;
        intent.confidence = "high".to_string();
        return intent;
    }

    if first == "review" {
        intent.action = ShellAction::Review;
        intent.confidence = "high".to_string();
        if let Ok(re_hash) = regex::Regex::new(r"\b([0-9a-f]{7,40})\b") {
            if let Some(cap) = re_hash.captures(&low) {
                intent.commit = Some(cap[1].to_string());
            }
        }
        if let Ok(re_from) = regex::Regex::new(r"\b(main|master|head~\d+|head\^\d*)\b") {
            if let Some(cap) = re_from.captures(&low) {
                intent.from = Some(cap[1].to_string());
            }
        }
        if low.contains("staged") {
            intent.staged = true;
        }
        return intent;
    }

    if first == "docs" {
        intent.action = ShellAction::Docs;
        intent.confidence = "high".to_string();
        intent.file = extract_file_path(input);
        return intent;
    }

    if first == "explain" {
        intent.action = ShellAction::Explain;
        intent.confidence = "high".to_string();
        intent.file = extract_file_path(input);
        return intent;
    }

    let file = extract_file_path(input);
    if let Some(ref f) = file {
        if input == f {
            intent.action = ShellAction::Explain;
            intent.confidence = "high".to_string();
            intent.file = Some(f.clone());
            return intent;
        }
    }

    if looks_like_question(&low, input) {
        intent.action = ShellAction::Ask;
        intent.confidence = "high".to_string();
        intent.question = Some(input.to_string());
    } else {
        intent.action = ShellAction::Askf;
        intent.confidence = "high".to_string();
        intent.task = Some(input.to_string());
    }

    intent
}

fn extract_json(text: &str) -> Option<BrainResponse> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    if start > end {
        return None;
    }
    let json_str = &text[start..=end];
    serde_json::from_str(json_str).ok()
}

fn json_to_intent(parsed: &BrainResponse) -> ClassifiedIntent {
    let command = &parsed.command;
    let args = &parsed.args;

    let mut intent = ClassifiedIntent {
        action: ShellAction::Unknown,
        file: None,
        task: None,
        question: None,
        commit: None,
        from: None,
        staged: false,
        confidence: "high".to_string(),
    };

    match command.as_str() {
        "index" => intent.action = ShellAction::Index,
        "scan" => intent.action = ShellAction::Scan,
        "watch" => intent.action = ShellAction::Watch,
        "log" => intent.action = ShellAction::Log,
        "undo" => intent.action = ShellAction::Undo,
        "help" => intent.action = ShellAction::Help,
        "exit" => intent.action = ShellAction::Exit,
        "none" => intent.action = ShellAction::None,
        "explain" => {
            intent.action = ShellAction::Explain;
            intent.file = args.first().cloned();
        }
        "docs" => {
            intent.action = ShellAction::Docs;
            intent.file = args.first().cloned();
        }
        "askf" => {
            intent.action = ShellAction::Askf;
            intent.task = args.first().cloned();
        }
        "ask" => {
            intent.action = ShellAction::Ask;
            intent.question = args.first().cloned();
        }
        "review" => {
            intent.action = ShellAction::Review;
            let mut i = 0;
            while i < args.len() {
                if args[i] == "--commit" && i + 1 < args.len() {
                    intent.commit = Some(args[i + 1].clone());
                    i += 2;
                } else if args[i] == "--from" && i + 1 < args.len() {
                    intent.from = Some(args[i + 1].clone());
                    i += 2;
                } else if args[i] == "--staged" {
                    intent.staged = true;
                    i += 1;
                } else {
                    i += 1;
                }
            }
        }
        _ => {
            intent.action = ShellAction::Unknown;
            intent.confidence = "low".to_string();
        }
    }
    intent
}

async fn classify_with_brain(
    input: &str,
    history: &[BrainTurn],
    files_map: &str,
    config: &UnevenConfig,
) -> Option<(ClassifiedIntent, String)> {
    let system_instructions = SYSTEM.to_string();
    let mut prompt_lines = vec![system_instructions, "".to_string()];
    if !files_map.is_empty() {
        prompt_lines.push("PROJECT FILES MAP (Relative paths):".to_string());
        prompt_lines.push(files_map.to_string());
        prompt_lines.push("".to_string());
    }
    for turn in history {
        if turn.role == "user" {
            prompt_lines.push(format!("User: {}", turn.content));
        } else {
            prompt_lines.push(format!("Assistant (JSON): {}", turn.content));
        }
    }
    prompt_lines.push(format!("User: {}", input));
    let prompt = prompt_lines.join("\n");

    let threads = config.brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    let params = InferParams {
        model: config.brain.model.clone(),
        threads,
        max_tokens: config.brain.max_tokens,
        temperature: config.brain.temperature as f64,
        repeat_penalty: 1.1,
        max_context: 4096,
        grammar: None,
        provider: Some(config.brain.provider.clone()),
        system: Some(SYSTEM.to_string()),
        history: None,
    };

    let res = uneven_core::infrastructure::llm::infer_with_params(&prompt, &params).await.ok()?;
    let parsed = extract_json(&res.content)?;
    let intent = json_to_intent(&parsed);
    Some((intent, parsed.message))
}

pub async fn classify(
    input: &str,
    history: &[BrainTurn],
    files_map: &str,
    config: &UnevenConfig,
) -> (ClassifiedIntent, String) {
    let quick = classify_intent(input);
    let is_utility = matches!(
        quick.action,
        ShellAction::Exit
            | ShellAction::Help
            | ShellAction::Log
            | ShellAction::Undo
            | ShellAction::Index
            | ShellAction::Scan
            | ShellAction::Watch
    );

    if quick.confidence == "high" && is_utility {
        return (quick, String::new());
    }

    if config.brain.provider != "local" && !config.brain.provider.is_empty() {
        if let Some((intent, message)) = classify_with_brain(input, history, files_map, config).await {
            return (intent, message);
        }
    }

    (quick, String::new())
}

async fn run_inference_streaming(
    prompt: &str,
    system_instructions: &str,
    config: &UnevenConfig,
) -> Result<String> {
    let threads = config.brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    init_llm(&config.brain.provider, &config.brain.model, threads).await?;

    let chat_template = detect_template(&config.brain.model);
    let prompt_to_use = if config.brain.provider == "local" {
        apply_template(&chat_template, system_instructions, &[], prompt)
    } else {
        prompt.to_string()
    };

    let stop_guardian = Arc::new(AtomicBool::new(false));
    let stop_guardian_clone = stop_guardian.clone();

    if config.brain.provider == "local" {
        tokio::spawn(async move {
            let mut cpu_sample = explain::get_cpu_stats();
            let mut cpu_violations = 0;

            while !stop_guardian_clone.load(Ordering::Relaxed) {
                tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;

                // Memory check
                let free_mem = explain::get_free_memory_mb();
                if free_mem < 200 {
                    uneven_core::infrastructure::llm::interrupt_local_inference();
                    eprintln!("\n{}", truecolor_bold("  Safety interrupt: Memory critically low", 255, 107, 53));
                    std::process::exit(0);
                }

                // CPU check
                if let Some((idle1, total1)) = cpu_sample {
                    if let Some((idle2, total2)) = explain::get_cpu_stats() {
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
                    cpu_sample = explain::get_cpu_stats();
                }
            }
        });
    }

    let params = InferParams {
        model: config.brain.model.clone(),
        threads,
        max_tokens: config.brain.max_tokens,
        temperature: config.brain.temperature as f64,
        repeat_penalty: 1.1,
        max_context: 4096,
        grammar: None,
        provider: Some(config.brain.provider.clone()),
        system: Some(system_instructions.to_string()),
        history: None,
    };

    println!("{}", truecolor("  ┌─ Response", 107, 122, 150));
    print!("  │\n  │  ");
    std::io::stdout().flush()?;

    let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(100);
    let tx_clone = tx.clone();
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

    let mut full_response = String::new();
    while let Some(token) = rx.recv().await {
        let parts: Vec<&str> = token.split('\n').collect();
        for (i, part) in parts.iter().enumerate() {
            if i > 0 {
                print!("\n  │  ");
            }
            print!("{}", truecolor(part, 232, 237, 245));
        }
        std::io::stdout().flush()?;
        full_response.push_str(&token);
    }

    stop_guardian.store(true, Ordering::Relaxed);

    let result = inference_handle.await??;
    println!("\n{}", truecolor("  └─ Done", 107, 122, 150));
    println!("{}", truecolor(&format!("     [Tokens used: {}]", result.tokens_used), 107, 122, 150));
    
    Ok(full_response)
}

async fn spawn_subcommand(args: &[&str]) -> Result<i32> {
    SUBPROCESS_RUNNING.store(true, std::sync::atomic::Ordering::Relaxed);
    let current_exe = std::env::current_exe()?;
    let mut child = tokio::process::Command::new(current_exe)
        .args(args)
        .spawn()?;
    let status = child.wait().await?;
    SUBPROCESS_RUNNING.store(false, std::sync::atomic::Ordering::Relaxed);
    Ok(status.code().unwrap_or(0))
}

fn get_hint(action: &ShellAction) -> Option<&'static str> {
    match action {
        ShellAction::Index => Some("Project indexed. Try \"scan\" or ask anything about your code."),
        ShellAction::Scan => Some("Scan complete. Use \"watch\" to monitor errors in real time."),
        ShellAction::Watch => Some("Watcher stopped. Back to interactive mode."),
        ShellAction::Explain => Some("Want more detail? Ask a question or try \"docs <file>\"."),
        ShellAction::Review => Some("Review done. Use \"watch\" to catch live errors or \"undo\" to revert the last fix."),
        ShellAction::Docs => Some("Tip: use --out docs/<file>.md via CLI to save output to a file."),
        ShellAction::Undo => Some("Fix reverted. The code is back to its previous state."),
        _ => None,
    }
}

fn print_welcome(version: &str, brain: &str) {
    let d = |s: &str| truecolor(s, 107, 122, 150);
    println!();
    ui::box_welcome(version, brain);
    println!();
    println!("{}", d("  How can I help you today? (type \"help\" or \"exit\")"));
    println!();
}

fn print_shell_help() {
    let a = |s: &str| truecolor(s, 168, 200, 255);
    let d = |s: &str| truecolor(s, 107, 122, 150);

    let w = |phrase: &str, desc: &str| {
        println!("  {}{}", a(&format!("{:width$}", phrase, width = 36)), d(desc));
    };

    println!();
    println!("{}", d("  What I can do for you:"));
    println!();
    w("\"index my project\"", "Learn your codebase and docs");
    w("\"scan\"", "Check for vulnerabilities and malware");
    w("\"watch\"", "Monitor terminal errors and fix them automatically");
    w("\"explain src/app.ts\"", "Explain a file in plain English");
    w("\"review my last commit\"", "AI code review of the latest commit");
    w("\"docs src/utils.ts\"", "Generate Markdown API documentation");
    w("\"create a login endpoint\"", "Create or edit files for a given task");
    w("\"<any question>\"", "Ask anything about the project");
    w("\"log\"", "Show Uneven activity history");
    w("\"undo\"", "Revert the last fix that was applied");
    w("\"exit\"", "Leave the interactive shell");
    println!();
    println!("{}", d("  Tip: all CLI subcommands still work directly (uneven-ai watch, etc.)"));
    println!();
}

pub async fn run() -> Result<()> {
    let root = loader::find_project_root(None);
    let mut config = loader::load_config(&root)?;
    let static_strip_re = regex::Regex::new(r"(?i)FILE:\s*\S+\n```[\s\S]*?```\s*END_FILE\n?").ok();

    let threads = config.brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    let _ = init_llm(&config.brain.provider, &config.brain.model, threads).await;

    let version = "1.10.6";
    let active_brain = format!("{} / {}", config.brain.provider, config.brain.model);
    print_welcome(version, &active_brain);

    tokio::spawn(async {
        loop {
            let _ = tokio::signal::ctrl_c().await;
            if !SUBPROCESS_RUNNING.load(std::sync::atomic::Ordering::Relaxed) {
                println!("{}", truecolor("\n  Goodbye!\n", 107, 122, 150));
                std::process::exit(0);
            }
        }
    });

    let project_name = root.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("project");

    let project_name_watcher = project_name.to_string();

    let pending_index = Arc::new(AtomicBool::new(false));
    let pending_index_clone = pending_index.clone();
    
    let config_path = root.join("uneven.config.ts");
    let mut _watcher = None;
    if config_path.exists() {
        if let Ok(mut fw) = uneven_core::infrastructure::watcher::file::FileWatcher::new(move |_path| {
            pending_index_clone.store(true, Ordering::Relaxed);
            print!(
                "\n\n{} {} \n  {} {} {} ",
                style("  [Config]").yellow(),
                truecolor("uneven.config.ts modificado. Pressione Enter para recarregar o índice.", 107, 122, 150),
                truecolor("uneven", 232, 237, 245),
                truecolor(&format!("({})", project_name_watcher), 107, 122, 150),
                truecolor("◈", 168, 200, 255)
            );
            let _ = std::io::stdout().flush();
        }) {
            if fw.watch(&config_path.to_string_lossy()).is_ok() {
                _watcher = Some(fw);
            }
        }
    }

    let mut history: Vec<BrainTurn> = Vec::new();
    let safety = SafetyGuard::new();

    loop {
        if pending_index.swap(false, Ordering::Relaxed) {
            println!(
                "\n{} {}",
                truecolor("  ◈ ", 168, 200, 255),
                truecolor("Sincronizando novas configurações (index)...", 107, 122, 150)
            );
            let _ = spawn_subcommand(&["index"]).await;
            if let Ok(new_cfg) = loader::load_config(&root) {
                config = new_cfg;
            }
        }

        print!(
            "  {} {} {} ",
            truecolor("uneven", 232, 237, 245),
            truecolor(&format!("({})", project_name), 107, 122, 150),
            truecolor("◈", 168, 200, 255)
        );
        std::io::stdout().flush()?;

        let input = tokio::select! {
            res = tokio::task::spawn_blocking(|| {
                let mut buf = String::new();
                std::io::stdin().read_line(&mut buf).map(|_| buf)
            }) => {
                match res {
                    Ok(Ok(line)) => line,
                    _ => break,
                }
            }
            _ = tokio::signal::ctrl_c() => {
                break;
            }
        };

        let trimmed = input.trim();
        if trimmed.is_empty() {
            continue;
        }

        let tokens = tokenize_shell_input(trimmed);
        if tokens.is_empty() {
            continue;
        }

        let cmd = tokens[0].to_lowercase();

        let is_subprocess_cmd = matches!(
            cmd.as_str(),
            "init"
                | "info"
                | "start"
                | "watch"
                | "index"
                | "chat"
                | "autofix"
                | "analyze"
                | "review"
                | "pentest"
                | "scan"
                | "test"
                | "undo"
                | "restore"
                | "diff"
                | "ci"
                | "remote-shell"
                | "log"
                | "reset"
                | "license"
                | "update"
        );

        if is_subprocess_cmd {
            let args = if cmd == "analyze" {
                let input_after_analyze = trimmed.strip_prefix("analyze").unwrap_or("").trim();
                parse_analyze_input(input_after_analyze)
            } else {
                tokens.clone()
            };

            let args_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();

            // Elegant execution message
            let action_desc = match cmd.as_str() {
                "init" => "Initializing Uneven…",
                "info" => "Loading system diagnostics…",
                "start" => "Starting Uneven agent…",
                "watch" => "Starting watcher… Press Ctrl+C to stop and return to the shell.",
                "index" => "Indexing your project…",
                "chat" => "Starting chat mode…",
                "autofix" => "Starting proactive autofix service…",
                "analyze" => "Running database analysis and BI generation…",
                "review" => "Running code review…",
                "pentest" => "Running security pentest…",
                "scan" => "Scanning for vulnerabilities and malicious patterns…",
                "test" => "Running project tests…",
                "undo" => "Reverting last fix…",
                "restore" => "Restoring file snapshot…",
                "diff" => "Reviewing pending fix suggestions…",
                "ci" => "Running CI pipeline…",
                "remote-shell" => "Starting remote shell server…",
                "log" => "Loading activity log…",
                "reset" => "Clearing memory and starting fresh…",
                "license" => "Managing Uneven license…",
                "update" => "Checking for updates…",
                _ => "Running command…",
            };

            println!("\n{}", truecolor(&format!("  ↳ {}", action_desc), 107, 122, 150));
            println!();

            let code = spawn_subcommand(&args_refs).await.unwrap_or(1);

            // Success hint if code == 0
            if code == 0 {
                let hint = match cmd.as_str() {
                    "index" => Some("Project indexed. Try \"scan\" or ask anything about your code."),
                    "scan" => Some("Scan complete. Use \"watch\" to monitor errors in real time."),
                    "watch" => Some("Watcher stopped. Back to interactive mode."),
                    "review" => Some("Review done. Use \"watch\" to catch live errors or \"undo\" to revert the last fix."),
                    "undo" => Some("Fix reverted. The code is back to its previous state."),
                    _ => None,
                };
                if let Some(h) = hint {
                    println!("\n{} {}", truecolor("  ◈ ", 0, 255, 140), truecolor(h, 107, 122, 150));
                    println!();
                }
            }

            continue;
        }

        let is_inline_cmd = matches!(
            cmd.as_str(),
            "exit" | "quit" | "help" | "ask" | "askf" | "explain" | "docs"
        );

        let (intent, message) = if is_inline_cmd {
            let mut intent = ClassifiedIntent {
                action: ShellAction::Unknown,
                file: None,
                task: None,
                question: None,
                commit: None,
                from: None,
                staged: false,
                confidence: "high".to_string(),
            };

            match cmd.as_str() {
                "exit" | "quit" => {
                    intent.action = ShellAction::Exit;
                }
                "help" => {
                    intent.action = ShellAction::Help;
                }
                "ask" => {
                    intent.action = ShellAction::Ask;
                    let raw_args = trimmed.strip_prefix("ask").unwrap_or("").trim();
                    let question = if (raw_args.starts_with('"') && raw_args.ends_with('"'))
                        || (raw_args.starts_with('\'') && raw_args.ends_with('\''))
                    {
                        if raw_args.len() >= 2 {
                            &raw_args[1..raw_args.len() - 1]
                        } else {
                            raw_args
                        }
                    } else {
                        raw_args
                    };
                    intent.question = Some(question.to_string());
                }
                "askf" => {
                    intent.action = ShellAction::Askf;
                    let raw_args = trimmed.strip_prefix("askf").unwrap_or("").trim();
                    let task = if (raw_args.starts_with('"') && raw_args.ends_with('"'))
                        || (raw_args.starts_with('\'') && raw_args.ends_with('\''))
                    {
                        if raw_args.len() >= 2 {
                            &raw_args[1..raw_args.len() - 1]
                        } else {
                            raw_args
                        }
                    } else {
                        raw_args
                    };
                    intent.task = Some(task.to_string());
                }
                "explain" => {
                    intent.action = ShellAction::Explain;
                    let raw_args = trimmed.strip_prefix("explain").unwrap_or("").trim();
                    let file = if (raw_args.starts_with('"') && raw_args.ends_with('"'))
                        || (raw_args.starts_with('\'') && raw_args.ends_with('\''))
                    {
                        if raw_args.len() >= 2 {
                            &raw_args[1..raw_args.len() - 1]
                        } else {
                            raw_args
                        }
                    } else {
                        raw_args
                    };
                    intent.file = if file.is_empty() { None } else { Some(file.to_string()) };
                }
                "docs" => {
                    intent.action = ShellAction::Docs;
                    let raw_args = trimmed.strip_prefix("docs").unwrap_or("").trim();
                    let file = if (raw_args.starts_with('"') && raw_args.ends_with('"'))
                        || (raw_args.starts_with('\'') && raw_args.ends_with('\''))
                    {
                        if raw_args.len() >= 2 {
                            &raw_args[1..raw_args.len() - 1]
                        } else {
                            raw_args
                        }
                    } else {
                        raw_args
                    };
                    intent.file = if file.is_empty() { None } else { Some(file.to_string()) };
                }
                _ => {}
            }

            (intent, String::new())
        } else {
            // Get project files map for brain classifier
            let dirs = config.knowledge.as_ref()
                .and_then(|k| k.dirs.clone())
                .unwrap_or_else(|| vec![".".to_string()]);
            let scanner = ProjectScanner::new(&root);
            let mut files = scanner.scan(dirs.clone()).unwrap_or_default();

            if let Some(extra_files) = config.knowledge.as_ref().and_then(|k| k.files.clone()) {
                for f in extra_files {
                    let normalized_f = f.replace('\\', "/");
                    let abs_path = root.join(&normalized_f);
                    if abs_path.exists() && abs_path.is_file() {
                        files.push(normalized_f);
                    }
                }
                files.sort();
                files.dedup();
            }

            let files_map = files.join("\n");
            classify(trimmed, &history, &files_map, &config).await
        };

        history.push(BrainTurn { role: "user".to_string(), content: trimmed.to_string() });
        if history.len() > 6 {
            history.drain(0..history.len() - 6);
        }

        if intent.action == ShellAction::Exit {
            break;
        }

        if !message.is_empty() {
            println!();
            println!(
                "{} {}",
                truecolor("  ◈ ", 168, 200, 255),
                truecolor(&message, 232, 237, 245)
            );
            history.push(BrainTurn { role: "assistant".to_string(), content: message });
            if history.len() > 6 {
                history.drain(0..history.len() - 6);
            }
        }

        let code = match intent.action {
            ShellAction::Index => {
                println!("{}", truecolor("\n  ↳ Indexing your project…\n", 107, 122, 150));
                spawn_subcommand(&["index"]).await.unwrap_or(1)
            }
            ShellAction::Scan => {
                println!("{}", truecolor("\n  ↳ Scanning for vulnerabilities and malicious patterns…\n", 107, 122, 150));
                spawn_subcommand(&["scan"]).await.unwrap_or(1)
            }
            ShellAction::Watch => {
                println!("{}", truecolor("\n  Starting watcher… Press Ctrl+C to stop and return to the shell.\n", 107, 122, 150));
                spawn_subcommand(&["watch"]).await.unwrap_or(1)
            }
            ShellAction::Log => {
                println!("{}", truecolor("\n  ↳ Loading activity log…\n", 107, 122, 150));
                spawn_subcommand(&["log"]).await.unwrap_or(1)
            }
            ShellAction::Undo => {
                println!("{}", truecolor("\n  ↳ Reverting last fix…\n", 107, 122, 150));
                spawn_subcommand(&["undo"]).await.unwrap_or(1)
            }
            ShellAction::Help => {
                print_shell_help();
                0
            }
            ShellAction::Exit => {
                break;
            }
            ShellAction::None => {
                0
            }
            ShellAction::Review => {
                let mut args = vec!["review"];
                if let Some(ref c) = intent.commit {
                    args.push("--commit");
                    args.push(c);
                }
                if let Some(ref f) = intent.from {
                    args.push("--from");
                    args.push(f);
                }
                if intent.staged {
                    args.push("--staged");
                }
                println!("{}", truecolor("\n  ↳ Running code review…\n", 107, 122, 150));
                spawn_subcommand(&args).await.unwrap_or(1)
            }
            ShellAction::Explain => {
                let file = match intent.file {
                    Some(f) => f,
                    None => {
                        println!("\n{}", style("  Which file should I explain? e.g. \"explain src/app.ts\"").yellow());
                        "".to_string()
                    }
                };
                if !file.is_empty() {
                    let abs_path = root.join(&file);
                    if !abs_path.exists() || !abs_path.is_file() {
                        println!("\n{}", style(format!("  Failed to explain {}: File not found", file)).red());
                        1
                    } else {
                        let content = match fs::read_to_string(&abs_path) {
                            Ok(c) => c,
                            Err(e) => {
                                println!("\n{}", style(format!("  Failed to explain {}: {}", file, e)).red());
                                "".to_string()
                            }
                        };
                        if content.is_empty() {
                            1
                        } else {
                            println!("\n{}", truecolor(&format!("  ↳ Explaining {}…", file), 107, 122, 150));
                            println!();
                            let prompt = explain::build_explain_prompt(&file, &content, "");
                            let system_instructions = laws::get_context("explain");
                            
                            match run_inference_streaming(&prompt, &system_instructions, &config).await {
                                Ok(answer) => {
                                    history.push(BrainTurn { role: "assistant".to_string(), content: answer });
                                    if history.len() > 6 {
                                        history.drain(0..history.len() - 6);
                                    }
                                    0
                                }
                                Err(e) => {
                                    println!("{}", style(format!("  Failed to explain: {}", e)).red());
                                    1
                                }
                            }
                        }
                    }
                } else {
                    1
                }
            }
            ShellAction::Docs => {
                let file = match intent.file {
                    Some(f) => f,
                    None => {
                        println!("\n{}", style("  Which file should I document? e.g. \"docs src/parser.ts\"").yellow());
                        "".to_string()
                    }
                };
                if !file.is_empty() {
                    let abs_path = root.join(&file);
                    if !abs_path.exists() || !abs_path.is_file() {
                        println!("\n{}", style(format!("  Failed to generate documentation for {}: File not found", file)).red());
                        1
                    } else {
                        let content = match fs::read_to_string(&abs_path) {
                            Ok(c) => c,
                            Err(e) => {
                                println!("\n{}", style(format!("  Failed to generate documentation for {}: {}", file, e)).red());
                                "".to_string()
                            }
                        };
                        if content.is_empty() {
                            1
                        } else {
                            println!("\n{}", truecolor(&format!("  ↳ Generating documentation for {}…", file), 107, 122, 150));
                            println!();
                            let prompt = docs::build_docs_prompt(&file, &content, "", "md");
                            let system_instructions = laws::get_context("docs");
                            
                            match run_inference_streaming(&prompt, &system_instructions, &config).await {
                                Ok(answer) => {
                                    history.push(BrainTurn { role: "assistant".to_string(), content: answer });
                                    if history.len() > 6 {
                                        history.drain(0..history.len() - 6);
                                    }
                                    0
                                }
                                Err(e) => {
                                    println!("{}", style(format!("  Failed to document: {}", e)).red());
                                    1
                                }
                            }
                        }
                    }
                } else {
                    1
                }
            }
            ShellAction::Ask => {
                let question = match intent.question {
                    Some(q) => q,
                    None => "".to_string(),
                };
                if !question.is_empty() {
                    if let Err(err) = safety.validate_intent(&question) {
                        println!("\n{} {}", truecolor_bold("⚠️ [POLÍTICA DE SEGURANÇA]:", 255, 107, 53), err);
                        1
                    } else {
                        println!("\n{}", truecolor("  ↳ Looking up context… Press Ctrl+C to cancel.", 107, 122, 150));
                        println!();

                        let context = ContextAssembler::assemble(&question, &config, &root).await
                            .unwrap_or_else(|_| "(No relevant context found)\n\n".to_string());

                        let system_instructions = laws::get_context("ask");
                        let user_content = format!("{}\nQuestion: {}", context, question);

                        match run_inference_streaming(&user_content, &system_instructions, &config).await {
                            Ok(answer) => {
                                history.push(BrainTurn { role: "assistant".to_string(), content: answer });
                                if history.len() > 6 {
                                    history.drain(0..history.len() - 6);
                                }
                                0
                            }
                            Err(e) => {
                                println!("{}", style(format!("  Failed to answer: {}", e)).red());
                                1
                            }
                        }
                    }
                } else {
                    1
                }
            }
            ShellAction::Askf => {
                let task = match intent.task {
                    Some(t) => t,
                    None => "".to_string(),
                };
                if !task.is_empty() {
                    let session_id = uuid::Uuid::new_v4().to_string()[..6].to_uppercase();
                    println!("  ↳ Thinking...");
                    let _ = std::io::stdout().flush();

                    let prompt = askf::build_prompt(&task, &session_id);
                    let threads = config.brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
                    let llm_init_res = init_llm(&config.brain.provider, &config.brain.model, threads).await;

                    if let Err(e) = llm_init_res {
                        println!("{}", style(format!("  Failed to initialize LLM: {}", e)).red());
                        1
                    } else {
                        let params = InferParams {
                            model: config.brain.model.clone(),
                            threads,
                            max_tokens: config.brain.max_tokens,
                            temperature: config.brain.temperature as f64,
                            repeat_penalty: 1.1,
                            max_context: 4096,
                            grammar: None,
                            provider: Some(config.brain.provider.clone()),
                            system: None,
                            history: None,
                        };

                        let infer_res = uneven_core::infrastructure::llm::infer_with_params(&prompt, &params).await;
                        match infer_res {
                            Ok(res) => {
                                let answer = res.content;
                                history.push(BrainTurn { role: "assistant".to_string(), content: answer.clone() });
                                if history.len() > 6 {
                                    history.drain(0..history.len() - 6);
                                }

                                let mut files = askf::parse_files_with_id(&answer, &session_id);
                                if files.is_empty() {
                                    files = askf::parse_files(&answer);
                                }

                                if !files.is_empty() {
                                    println!();
                                    println!(
                                        "{} {}",
                                        truecolor("  ◈ ", 168, 200, 255),
                                        truecolor(&format!("Requested {} file{}...", files.len(), if files.len() > 1 { "s" } else { "" }), 107, 122, 150)
                                    );
                                    println!();

                                    let mut overwrite_all = false;

                                    for file in files {
                                        let safe_filename = file.filename.replace('\\', "/");
                                        let file_path = root.join(&safe_filename);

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
                                            let _ = std::io::stdout().flush();
                                            
                                            let mut choice = String::new();
                                            if std::io::stdin().read_line(&mut choice).is_ok() {
                                                let choice = choice.trim().to_lowercase();
                                                if choice == "a" {
                                                    overwrite_all = true;
                                                } else if choice != "y" {
                                                    println!("     Skipping {}", file.filename);
                                                    continue;
                                                }
                                            } else {
                                                break;
                                            }
                                        }

                                        if let Some(parent) = file_path.parent() {
                                            let _ = fs::create_dir_all(parent);
                                        }

                                        if fs::write(&file_path, &file.content).is_ok() {
                                            let size_kb = (file.content.len() as f64 / 1024.0).to_string();
                                            println!(
                                                "{} {}{}",
                                                truecolor("  ✓ ", 0, 255, 140),
                                                truecolor(&file.filename, 232, 237, 245),
                                                truecolor(&format!(" ({:.1} KB)", size_kb.parse::<f64>().unwrap_or(0.0)), 107, 122, 150)
                                            );
                                        }
                                    }
                                    println!();

                                    let strip_pattern = format!(
                                        r"(?i)FILE_{}:\s*\S+\s*\n\s*```[\s\S]*?```\s*END_FILE_{}\n?",
                                        session_id, session_id
                                    );
                                    let mut explanation = answer.clone();
                                    if let Ok(re) = regex::Regex::new(&strip_pattern) {
                                        explanation = re.replace_all(&explanation, "").to_string();
                                    }
                                    if let Some(ref re) = static_strip_re {
                                        explanation = re.replace_all(&explanation, "").to_string();
                                    }

                                    let explanation = explanation.trim().to_string();
                                    if !explanation.is_empty() {
                                        println!("{} {}", truecolor("  ◈ ", 168, 200, 255), truecolor("Summary:", 107, 122, 150));
                                        for line in explanation.lines() {
                                            println!("    {}", truecolor(line, 107, 122, 150));
                                        }
                                        println!();
                                    }

                                    println!("{}", truecolor(&format!("  [Tokens used: {}]", res.tokens_used), 107, 122, 150));
                                    println!();
                                } else {
                                    println!("{}", truecolor("  › The LLM did not declare any files.", 107, 122, 150));
                                    println!("{}", truecolor("  › Try: \"create a file called index.html with a login form\"", 107, 122, 150));
                                    println!();
                                    println!("{}", truecolor(&format!("  [Tokens used: {}]", res.tokens_used), 107, 122, 150));
                                    println!();
                                }
                                0
                            }
                            Err(e) => {
                                println!("{}", style(format!("  Failed to run task: {}", e)).red());
                                1
                            }
                        }
                    }
                } else {
                    1
                }
            }
            ShellAction::Unknown => {
                println!(
                    "\n{} {}\n{}{}",
                    truecolor("  Not sure what you meant. ", 255, 235, 59),
                    truecolor("I can help with:", 107, 122, 150),
                    truecolor("  index · scan · watch · explain <file> · review · docs <file>\n", 107, 122, 150),
                    truecolor("  questions about your project · log · undo · help · exit\n", 107, 122, 150)
                );
                1
            }
        };

        if code == 0 {
            if let Some(hint) = get_hint(&intent.action) {
                println!();
                println!("{} {}", truecolor("  ◈ ", 0, 255, 140), truecolor(hint, 107, 122, 150));
                println!();
            }
        }
    }

    println!("{}", truecolor("\n  Goodbye!\n", 107, 122, 150));
    std::process::exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_looks_like_question() {
        assert!(looks_like_question("como funciona o banco?", "como funciona o banco?"));
        assert!(looks_like_question("what is this", "what is this"));
        assert!(looks_like_question("o que é isso", "o que é isso"));
        assert!(looks_like_question("qual arquivo mudar", "qual arquivo mudar"));
        assert!(!looks_like_question("crie um arquivo", "crie um arquivo"));
    }

    #[test]
    fn test_classify_intent_utility() {
        assert_eq!(classify_intent("exit").action, ShellAction::Exit);
        assert_eq!(classify_intent("help").action, ShellAction::Help);
        assert_eq!(classify_intent("log").action, ShellAction::Log);
        assert_eq!(classify_intent("undo").action, ShellAction::Undo);
        assert_eq!(classify_intent("index").action, ShellAction::Index);
        assert_eq!(classify_intent("scan").action, ShellAction::Scan);
        assert_eq!(classify_intent("watch").action, ShellAction::Watch);
    }

    #[test]
    fn test_classify_intent_explain_and_docs() {
        let explain_intent = classify_intent("explain src/app.ts");
        assert_eq!(explain_intent.action, ShellAction::Explain);
        assert_eq!(explain_intent.file, Some("src/app.ts".to_string()));

        let explain_bare = classify_intent("src/app.ts");
        assert_eq!(explain_bare.action, ShellAction::Explain);
        assert_eq!(explain_bare.file, Some("src/app.ts".to_string()));

        let docs_intent = classify_intent("docs src/utils.js");
        assert_eq!(docs_intent.action, ShellAction::Docs);
        assert_eq!(docs_intent.file, Some("src/utils.js".to_string()));
    }

    #[test]
    fn test_classify_intent_review() {
        let review1 = classify_intent("review --commit abc1234");
        assert_eq!(review1.action, ShellAction::Review);
        assert_eq!(review1.commit, Some("abc1234".to_string()));

        let review2 = classify_intent("review --from main --staged");
        assert_eq!(review2.action, ShellAction::Review);
        assert_eq!(review2.from, Some("main".to_string()));
        assert!(review2.staged);
    }

    #[test]
    fn test_classify_intent_fallback() {
        // Question fallback -> Ask
        let ask_intent = classify_intent("como configurar o banco?");
        assert_eq!(ask_intent.action, ShellAction::Ask);
        assert_eq!(ask_intent.question, Some("como configurar o banco?".to_string()));

        // General natural language task -> Askf
        let askf_intent = classify_intent("crie uma rota de autenticação com jwt");
        assert_eq!(askf_intent.action, ShellAction::Askf);
        assert_eq!(askf_intent.task, Some("crie uma rota de autenticação com jwt".to_string()));
    }

    #[test]
    fn test_tokenize_shell_input() {
        let tokens = tokenize_shell_input("scan -d \"./src dir\" --report");
        assert_eq!(tokens, vec!["scan", "-d", "./src dir", "--report"]);

        let tokens_single = tokenize_shell_input("explain 'src/utils/math.rs'");
        assert_eq!(tokens_single, vec!["explain", "src/utils/math.rs"]);

        let escaped = tokenize_shell_input("hello\\ world");
        assert_eq!(escaped, vec!["hello world"]);
    }

    #[test]
    fn test_parse_analyze_input() {
        // Pure prompt without flags
        let parsed = parse_analyze_input("como está o faturamento?");
        assert_eq!(
            parsed,
            vec![
                "analyze".to_string(),
                "--prompt".to_string(),
                "como está o faturamento?".to_string()
            ]
        );

        // Mixed flags and prompt
        let parsed_mixed = parse_analyze_input("qual tabela tem mais registros --theme light --report html");
        assert_eq!(
            parsed_mixed,
            vec![
                "analyze".to_string(),
                "--theme".to_string(),
                "light".to_string(),
                "--report".to_string(),
                "html".to_string(),
                "--prompt".to_string(),
                "qual tabela tem mais registros".to_string()
            ]
        );

        // Flags only
        let parsed_only_flags = parse_analyze_input("--clear-cache");
        assert_eq!(parsed_only_flags, vec!["analyze".to_string(), "--clear-cache".to_string()]);
    }
}
