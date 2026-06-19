use anyhow::Result;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use uneven_core::UnevenConfig;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::security::laws;
use uneven_core::infrastructure::llm::{InferParams, init as init_llm, infer_with_params};
use uneven_core::infrastructure::llm::history_manager::optimize_context;

pub type ChatSessions = Arc<Mutex<HashMap<String, Vec<(String, String)>>>>;

pub async fn handle_chat_message(
    session_id: &str,
    user_message: &str,
    config: &UnevenConfig,
    sessions: ChatSessions,
) -> Result<String> {
    let root = loader::find_project_root(None);

    // Automatically run silent index to keep knowledge base up-to-date
    let _ = super::index::run(None, false, false, false, None, false).await;

    let brain = config.get_brain_for_command("chat");

    let system_instructions = laws::get_context("shell");
    let threads = brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);

    // Initialize LLM
    init_llm(&brain.provider, &brain.model, threads).await?;

    // Get a copy of session history
    let mut history = {
        let mut map = sessions.lock().unwrap();
        map.entry(session_id.to_string()).or_default().clone()
    };

    let mut loaded_files: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut file_content_cache: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut attempts = 3;
    let mut force_answer = false;
    let mut final_raw_response_content = String::new();
    let base_history = history.clone();

    while attempts > 0 {
        // 1. Build context block from Cache 3
        let mut context_block = String::new();
        if !file_content_cache.is_empty() {
            context_block.push_str("## RELEVANT CONTEXT (KNOWLEDGE MAP)\n\n");
            for content in file_content_cache.values() {
                context_block.push_str(content);
            }
        }

        // Attach context block to user message
        let prompt_with_context = if context_block.is_empty() {
            user_message.to_string()
        } else {
            format!("{}\n{}", context_block, user_message)
        };

        let mut prompt_to_use = prompt_with_context.clone();
        let mut system_instructions_to_use = if force_answer {
            format!(
                "{}\n\n[SYSTEM WARNING: You already have access to the files: {:?}. \
                Do NOT request any more files using [NEED_FILE]. Answer the question now using ONLY the current context.]",
                system_instructions,
                loaded_files
            )
        } else {
            system_instructions.clone()
        };

        // If not local, optimize context using history
        let mut iter_history = base_history.clone();
        if brain.provider != "local" {
            // Pre-push user's turn with context to iter_history
            iter_history.push(("user".to_string(), prompt_with_context.clone()));

            let files_map = super::interactive::get_project_files_map(config, &root);
            prompt_to_use = optimize_context(
                &mut iter_history,
                &prompt_with_context,
                &system_instructions_to_use,
                Some(&files_map),
            );

            // Update the last turn in history to the optimized prompt
            if let Some(last_turn) = iter_history.last_mut() {
                if last_turn.0 == "user" {
                    last_turn.1 = prompt_to_use.clone();
                }
            }

            system_instructions_to_use = String::new();
        }

        let chat_template = uneven_core::infrastructure::llm::inference::chat_template::detect_template(&brain.model);
        let final_prompt = if brain.provider == "local" {
            let past_turns = if iter_history.len() > 1 {
                &iter_history[..iter_history.len() - 1]
            } else {
                &[]
            };
            let local_chat_history = past_turns.iter().map(|turn| {
                uneven_core::infrastructure::llm::inference::chat_template::ChatTurn {
                    role: turn.0.clone(),
                    content: turn.1.clone(),
                }
            }).collect::<Vec<_>>();
            uneven_core::infrastructure::llm::inference::chat_template::apply_template(
                &chat_template,
                &system_instructions_to_use,
                &local_chat_history,
                &prompt_to_use,
            )
        } else {
            prompt_to_use
        };

        let system_param = if system_instructions_to_use.is_empty() {
            None
        } else {
            Some(system_instructions_to_use)
        };

        // Exclude the current user turn from `history` parameter since it's passed as `prompt`
        let api_history = if brain.provider != "local" {
            if iter_history.len() > 1 {
                Some(iter_history[..iter_history.len() - 1].to_vec())
            } else {
                None
            }
        } else {
            None
        };

        let params = InferParams {
            model: brain.model.clone(),
            threads,
            max_tokens: brain.max_tokens,
            temperature: brain.temperature as f64,
            repeat_penalty: 1.1,
            max_context: 4096,
            grammar: None,
            provider: Some(brain.provider.clone()),
            system: system_param,
            history: api_history,
        };

        let response = infer_with_params(&final_prompt, &params).await?;

        // Parse tags
        let requested_files = super::interactive::parse_all_need_file_tags(&response.content);
        if requested_files.is_empty() {
            final_raw_response_content = response.content.clone();
            history = iter_history;
            if brain.provider == "local" {
                history.push(("user".to_string(), final_prompt.clone()));
            }
            break;
        }

        let new_files: std::collections::HashSet<String> = requested_files.difference(&loaded_files).cloned().collect();

        if new_files.is_empty() {
            // Loop detected
            force_answer = true;
            attempts = 1;
            continue;
        }

        // Load new files
        for path in &new_files {
            if let Some(formatted) = super::interactive::load_and_format_file(&root, path) {
                file_content_cache.insert(path.clone(), formatted);
                loaded_files.insert(path.clone());
            }
        }

        attempts -= 1;
    }

    let mut clean_response = final_raw_response_content.clone();

    // Check if the response contains any files generated using the FILE_SESSIONID format
    // Try to parse files using any alphanumeric 6-character session ID or generic formats
    let mut files = Vec::new();
    if let Ok(re_session) = regex::Regex::new(r"(?i)FILE_([a-zA-Z0-9]{6})") {
        if let Some(cap) = re_session.captures(&final_raw_response_content) {
            let session_id = cap[1].to_string();
            files = super::askf::parse_files_with_id(&final_raw_response_content, &session_id);
            if files.is_empty() {
                // Try to parse using a regex that allows END_SESSIONID
                let pattern = format!(
                    r#"(?i)FILE_{}[\"\']?\s*[:=]?\s*[\"\']?[<\[\{{\(]?([^\s\]\[}}{{\"\',;<>\(\)]+)[\"\']?\s*[>\]}})]?\s*\n\s*```[\w]*\n([\s\S]*?)```\s*END_(?:FILE_)?{}"#,
                    session_id, session_id
                );
                if let Ok(re) = regex::Regex::new(&pattern) {
                    for cap in re.captures_iter(&final_raw_response_content) {
                        let filename = cap[1].trim().to_string();
                        let content = cap[2].to_string();
                        if super::askf::is_safe_filename(&filename) {
                            files.push(super::askf::ParsedFile {
                                filename,
                                content,
                                patches: Vec::new(),
                                is_patch: false,
                                delete: false,
                                rename_to: None,
                            });
                        }
                    }
                }
            }
        }
    }

    if files.is_empty() {
        files = super::askf::parse_files(&final_raw_response_content);
    }

    if !files.is_empty() {
        let _ = super::askf::write_parsed_files(&root, files);

        // Strip FILE_SESSIONID blocks
        if let Ok(re) = regex::Regex::new(r#"(?i)FILE_[a-zA-Z0-9]{6}[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n\s*```[\s\S]*?```\s*END_(?:FILE_)?[a-zA-Z0-9]{6}\n?"#) {
            clean_response = re.replace_all(&clean_response, "").to_string();
        }
        // Strip generic FILE: blocks
        if let Ok(re) = regex::Regex::new(r#"(?i)FILE[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n```[\s\S]*?```\s*END_FILE\n?"#) {
            clean_response = re.replace_all(&clean_response, "").to_string();
        }
        if let Ok(re) = regex::Regex::new(r#"(?i)FILE[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n[\s\S]*?END_FILE\n?"#) {
            clean_response = re.replace_all(&clean_response, "").to_string();
        }
        if let Ok(re) = regex::Regex::new(r#"(?i)FILE_[A-Z0-9]+[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n\s*```[\s\S]*?```\s*END_(?:FILE_)?[A-Z0-9]+\n?"#) {
            clean_response = re.replace_all(&clean_response, "").to_string();
        }
        if let Ok(re) = regex::Regex::new(r#"(?i)FILE_[A-Z0-9]+[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n\s*PATCH\n[\s\S]*?END_(?:FILE_)?[A-Z0-9]+\n?"#) {
            clean_response = re.replace_all(&clean_response, "").to_string();
        }
        if let Ok(re) = regex::Regex::new(r#"(?i)FILE_[A-Z0-9]+[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n\s*DELETE\n\s*END_(?:FILE_)?[A-Z0-9]+\n?"#) {
            clean_response = re.replace_all(&clean_response, "").to_string();
        }
        if let Ok(re) = regex::Regex::new(r#"(?i)FILE_[A-Z0-9]+[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n\s*RENAME:\s*\S+\n\s*END_(?:FILE_)?[A-Z0-9]+\n?"#) {
            clean_response = re.replace_all(&clean_response, "").to_string();
        }
        clean_response = clean_response.trim().to_string();
    }

    // Save updated history
    {
        let mut map = sessions.lock().unwrap();
        let session_history = map.entry(session_id.to_string()).or_default();
        
        *session_history = history;
        session_history.push(("assistant".to_string(), final_raw_response_content.clone()));

        let history_limit = if brain.provider == "local" { 8 } else { 14 };
        if session_history.len() > history_limit {
            session_history.drain(0..session_history.len() - history_limit);
        }
    }

    Ok(clean_response)
}
