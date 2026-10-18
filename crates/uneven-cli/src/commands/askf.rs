use crate::ui::truecolor;
use anyhow::Result;
use indicatif::ProgressBar;
use serde::{Deserialize, Serialize};
use std::path::Path;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::llm::inference::response_payload::extract_balanced_json;
use uneven_core::infrastructure::llm::{
    InferParams, infer_with_params_streaming, init as init_llm,
};
use uneven_core::infrastructure::security::SafetyGuard;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PatchObj {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub anchor: String,
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub rename_to: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileObject {
    #[serde(default)]
    pub session_id: String,
    pub summary: Option<String>,
    pub patch: Vec<PatchObj>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ResponsePayload {
    pub file: FileObject,
}

pub fn normalize_path(path: &Path) -> std::path::PathBuf {
    let components = path.components();
    let mut normalized = std::path::PathBuf::new();

    for component in components {
        match component {
            std::path::Component::Prefix(..) => {
                normalized.push(component.as_os_str());
            }
            std::path::Component::RootDir => {
                normalized.push(component.as_os_str());
            }
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                normalized.pop();
            }
            std::path::Component::Normal(c) => {
                normalized.push(c);
            }
        }
    }
    normalized
}

pub fn is_safe_path_internal(name: &str, root: &Path, external_dir: Option<&Path>) -> bool {
    let path = Path::new(name);

    let abs_target = if path.is_absolute() {
        path.to_path_buf()
    } else {
        root.join(path)
    };

    let normalized = normalize_path(&abs_target);
    let norm_root = normalize_path(root);

    if normalized.starts_with(&norm_root) {
        return true;
    }

    if let Some(ext) = external_dir {
        let norm_ext = normalize_path(ext);
        if normalized.starts_with(&norm_ext) {
            return true;
        }
    }

    false
}

pub fn is_safe_filename(name: &str) -> bool {
    let clean_name = name.replace('\\', "/");
    let root = loader::find_project_root(None);
    let config = loader::load_config(&root).ok();
    let ext_project = config
        .as_ref()
        .and_then(|c| c.knowledge.as_ref())
        .and_then(|k| k.external_project.as_ref())
        .map(std::path::PathBuf::from);

    is_safe_path_internal(&clean_name, &root, ext_project.as_deref())
}

fn backup_to_obsolete(root: &Path, file_path: &Path, relative_filename: &str) {
    if !file_path.exists() || !file_path.is_file() {
        return;
    }
    let obsolete_dir = root.join(".uneven").join("obsolete");
    let safe_rel = relative_filename.replace('\\', "/");
    let target_path = obsolete_dir.join(&safe_rel);

    if let Some(parent) = target_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let date_str = chrono::Utc::now().format("%Y%m%d_%H%M%S").to_string();
    let file_name_with_timestamp = if let Some(ext) = target_path.extension() {
        if let Some(name) = target_path.file_stem() {
            format!(
                "{}_{}.{}",
                name.to_string_lossy(),
                date_str,
                ext.to_string_lossy()
            )
        } else {
            format!(
                "{}_{}",
                target_path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy(),
                date_str
            )
        }
    } else {
        format!(
            "{}_{}",
            target_path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy(),
            date_str
        )
    };

    let final_target_path = target_path.with_file_name(file_name_with_timestamp);
    let _ = std::fs::copy(file_path, &final_target_path);
}

pub fn build_prompt(user_request: &str, session_id: &str) -> String {
    format!(
        r#"
CRITICAL: Code and inline comments must be strictly in English.

For this session, the unique ID is: {session_id}.
Respond using structured Markdown code blocks (```).
Do NOT return JSON. Format each file action as follows:

### Creating a file:
### File: <relative_path>
**Action**: `create`

```<language>
<full content of the file>
```

### Editing an existing file:
### File: <relative_path>
**Action**: `edit`

```<language>
<<<<<<< SEARCH
<exact lines to find and replace>
=======
<new replacement code, or empty to remove>
>>>>>>> REPLACE
```

### Appending to a file:
### File: <relative_path>
**Action**: `append` (anchor: `up` | `down`)

```<language>
<<<<<<< ANCHOR
<target line to anchor, or empty for top/bottom>
=======
<content to insert>
>>>>>>> REPLACE
```

### Deleting a file:
### File: <relative_path>
**Action**: `delete`

### Renaming a file:
### File: <old_relative_path>
**Action**: `rename` -> `<new_relative_path>`

User request: {user_request}
"#
    )
}

/// Cleans markdown code fences (```lang ... ``` or inline `...`) from raw content or search strings.
pub fn clean_code_fence(s: &str) -> String {
    let trimmed = s.trim();
    if trimmed.starts_with("```") {
        let after_opening = if let Some(idx) = trimmed.find('\n') {
            &trimmed[idx + 1..]
        } else {
            let without_ticks = trimmed.trim_start_matches('`');
            return without_ticks.trim_end_matches('`').to_string();
        };

        let trimmed_end = after_opening.trim_end();
        if trimmed_end.ends_with("```") {
            let without_closing = &trimmed_end[..trimmed_end.len() - 3];
            without_closing
                .trim_end_matches('\r')
                .trim_end_matches('\n')
                .to_string()
        } else {
            after_opening.to_string()
        }
    } else if trimmed.starts_with('`')
        && trimmed.ends_with('`')
        && trimmed.len() >= 2
        && !trimmed[1..trimmed.len() - 1].contains('`')
    {
        trimmed[1..trimmed.len() - 1].to_string()
    } else {
        s.to_string()
    }
}

fn extract_file_path_from_header(line: &str) -> Option<String> {
    for word in line.split_whitespace() {
        let clean = word.trim_matches(|c| {
            c == '`' || c == '*' || c == ':' || c == '#' || c == '"' || c == '\'' || c == '(' || c == ')'
        });
        if (clean.contains('/') || clean.contains('.')) && is_safe_filename(clean) {
            return Some(clean.to_string());
        }
    }
    None
}

fn extract_rename_target(line: &str) -> Option<String> {
    if let Some((_, target)) = line.split_once("->") {
        let clean = target
            .trim()
            .trim_matches(|c| c == '`' || c == '"' || c == '\'' || c == '*' || c == ' ');
        if is_safe_filename(clean) {
            return Some(clean.to_string());
        }
    }
    None
}

fn parse_search_replace_block(block: &str) -> (String, String) {
    if block.contains("<<<<<<< SEARCH") && block.contains("=======") && block.contains(">>>>>>> REPLACE") {
        let search_part = block.split("<<<<<<< SEARCH").nth(1).unwrap_or("");
        let (search, rest) = search_part.split_once("=======").unwrap_or(("", ""));
        let replace = rest.split(">>>>>>> REPLACE").next().unwrap_or("");
        return (
            search.trim_matches('\n').trim_matches('\r').to_string(),
            replace.trim_matches('\n').trim_matches('\r').to_string(),
        );
    }

    // Fallback: unified diff syntax (-- / ++)
    let lines: Vec<&str> = block.lines().collect();
    let has_minus = lines.iter().any(|l| l.starts_with("--"));
    let has_plus = lines.iter().any(|l| l.starts_with("++"));

    if has_minus || has_plus {
        let mut search_lines = Vec::new();
        let mut replace_lines = Vec::new();

        for line in lines {
            if let Some(stripped) = line.strip_prefix("--") {
                search_lines.push(stripped.trim_start());
            } else if let Some(stripped) = line.strip_prefix("++") {
                replace_lines.push(stripped.trim_start());
            } else {
                search_lines.push(line);
                replace_lines.push(line);
            }
        }

        return (search_lines.join("\n"), replace_lines.join("\n"));
    }

    (String::new(), block.to_string())
}

fn parse_anchor_block(block: &str) -> (String, String) {
    if block.contains("<<<<<<< ANCHOR") && block.contains("=======") && block.contains(">>>>>>> REPLACE") {
        let anchor_part = block.split("<<<<<<< ANCHOR").nth(1).unwrap_or("");
        let (anchor_code, rest) = anchor_part.split_once("=======").unwrap_or(("", ""));
        let insert_code = rest.split(">>>>>>> REPLACE").next().unwrap_or("");
        return (
            anchor_code.trim_matches('\n').trim_matches('\r').to_string(),
            insert_code.trim_matches('\n').trim_matches('\r').to_string(),
        );
    }
    (String::new(), block.to_string())
}

/// Parses Markdown-formatted file actions (e.g. ### File: path, Action: mode, ```lang ... ```)
pub fn parse_markdown_patches(response: &str, session_id: &str) -> Option<FileObject> {
    let mut patches = Vec::new();
    let mut summary = None;

    let lines: Vec<&str> = response.lines().collect();
    let mut i = 0;

    let mut current_path: Option<String> = None;
    let mut current_mode = "create".to_string();
    let mut current_anchor = String::new();

    while i < lines.len() {
        let line = lines[i].trim();

        // Check for summary
        if line.starts_with("## Summary")
            || line.starts_with("### Summary")
            || line.starts_with("**Summary**:")
            || line.starts_with("Summary:")
        {
            let sum_text = if let Some((_, text)) = line.split_once(':') {
                text.trim().to_string()
            } else if i + 1 < lines.len() {
                lines[i + 1].trim().to_string()
            } else {
                String::new()
            };
            if !sum_text.is_empty() {
                summary = Some(sum_text);
            }
        }

        // Check for File header
        if line.starts_with('#') || line.starts_with("**File") || line.starts_with("File:") {
            if let Some(path) = extract_file_path_from_header(line) {
                current_path = Some(path);
                current_mode = "create".to_string();
                current_anchor = String::new();
            }
        }

        // Check for Action line
        if line.to_lowercase().contains("action") {
            let lower = line.to_lowercase();
            if lower.contains("create") {
                current_mode = "create".to_string();
            } else if lower.contains("edit") {
                current_mode = "edit".to_string();
            } else if lower.contains("append") {
                current_mode = "append".to_string();
                if lower.contains("anchor: `up`") || lower.contains("anchor: up") {
                    current_anchor = "up".to_string();
                } else {
                    current_anchor = "down".to_string();
                }
            } else if lower.contains("delete") {
                current_mode = "delete".to_string();
                if let Some(ref path) = current_path {
                    patches.push(PatchObj {
                        path: path.clone(),
                        mode: "delete".to_string(),
                        anchor: String::new(),
                        search: String::new(),
                        content: String::new(),
                        rename_to: String::new(),
                    });
                    current_path = None;
                }
            } else if lower.contains("rename") {
                current_mode = "rename".to_string();
                if let Some(target) = extract_rename_target(line) {
                    if let Some(ref path) = current_path {
                        patches.push(PatchObj {
                            path: path.clone(),
                            mode: "rename".to_string(),
                            anchor: String::new(),
                            search: String::new(),
                            content: String::new(),
                            rename_to: target,
                        });
                        current_path = None;
                    }
                }
            }
        }

        // Check for code fence start
        if line.starts_with("```") {
            let fence_header = line.trim_start_matches('`').trim();
            if let Some((_, inline_path)) = fence_header.split_once(':') {
                let clean_p = inline_path.trim().trim_matches('`');
                if is_safe_filename(clean_p) {
                    current_path = Some(clean_p.to_string());
                }
            }

            i += 1;
            let mut code_lines = Vec::new();
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                code_lines.push(lines[i]);
                i += 1;
            }

            let block_text = code_lines.join("\n");

            if let Some(ref path) = current_path {
                let clean_path = path.clone();

                if current_mode == "edit" || block_text.contains("<<<<<<< SEARCH") {
                    let (search, content) = parse_search_replace_block(&block_text);
                    patches.push(PatchObj {
                        path: clean_path,
                        mode: "edit".to_string(),
                        anchor: String::new(),
                        search: clean_code_fence(&search),
                        content: clean_code_fence(&content),
                        rename_to: String::new(),
                    });
                } else if current_mode == "append" {
                    let (search, content) = if block_text.contains("<<<<<<< ANCHOR") {
                        parse_anchor_block(&block_text)
                    } else {
                        (String::new(), block_text.clone())
                    };
                    patches.push(PatchObj {
                        path: clean_path,
                        mode: "append".to_string(),
                        anchor: if current_anchor.is_empty() {
                            "down".to_string()
                        } else {
                            current_anchor.clone()
                        },
                        search: clean_code_fence(&search),
                        content: clean_code_fence(&content),
                        rename_to: String::new(),
                    });
                } else {
                    patches.push(PatchObj {
                        path: clean_path,
                        mode: "create".to_string(),
                        anchor: String::new(),
                        search: String::new(),
                        content: clean_code_fence(&block_text),
                        rename_to: String::new(),
                    });
                }

                current_path = None;
            }
        }

        i += 1;
    }

    if !patches.is_empty() {
        Some(FileObject {
            session_id: session_id.to_string(),
            summary,
            patch: patches,
        })
    } else {
        None
    }
}

/// Convert the AI's response to a `FileObject` and ensure the `session_id` is set
pub fn file_object(response: &str, session_id: &str) -> Option<FileObject> {
    // 1. First attempt: Parse structured Markdown (primary format for coding LLMs)
    if let Some(file_obj) = parse_markdown_patches(response, session_id) {
        if !file_obj.patch.is_empty() {
            return Some(file_obj);
        }
    }

    // 2. Second attempt: Direct JSON parsing (backward compatibility)
    if let Ok(payload) = serde_json::from_str::<ResponsePayload>(response) {
        return finalize(payload, session_id);
    }

    // 3. Third attempt: Strip outer code fence (```json ... ``` or ``` ... ```) and parse JSON
    let stripped = clean_code_fence(response);
    if let Ok(payload) = serde_json::from_str::<ResponsePayload>(&stripped) {
        return finalize(payload, session_id);
    }

    // 4. Fourth attempt: Extract balanced JSON from within text or code markers
    if let Some(json_str) = extract_balanced_json(response) {
        if let Ok(payload) = serde_json::from_str::<ResponsePayload>(&json_str) {
            return finalize(payload, session_id);
        }
    }
    if let Some(json_str) = extract_balanced_json(&stripped) {
        if let Ok(payload) = serde_json::from_str::<ResponsePayload>(&json_str) {
            return finalize(payload, session_id);
        }
    }

    None
}

/// Finalizes the file object by setting the session ID and cleaning code fences from patches
fn finalize(payload: ResponsePayload, session_id: &str) -> Option<FileObject> {
    let mut file_obj = payload.file;
    if file_obj.session_id.is_empty() {
        file_obj.session_id = session_id.to_string();
    }
    for patch in &mut file_obj.patch {
        patch.content = clean_code_fence(&patch.content);
        patch.search = clean_code_fence(&patch.search);
    }
    Some(file_obj)
}

/// Apply the file actions to disk
pub fn file_action(root: &Path, file_obj: &FileObject) {
    for patch in &file_obj.patch {
        let file_path = &patch.path;
        if file_path.is_empty() || !is_safe_filename(file_path) {
            continue;
        }

        let resolved_path = root.join(file_path);
        let content = clean_code_fence(&patch.content);
        let search = clean_code_fence(&patch.search);
        let rename_to = &patch.rename_to;
        let anchor = &patch.anchor;

        backup_to_obsolete(root, &resolved_path, file_path);

        match patch.mode.as_str() {
            "create" => {
                if let Some(parent) = resolved_path.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                let _ = std::fs::write(&resolved_path, &content);
                println!("  ✓ created file: {}", file_path);
            }
            "edit" => {
                if let Ok(file_text) = std::fs::read_to_string(&resolved_path) {
                    let updated_content = if !search.is_empty() && file_text.contains(&search) {
                        file_text.replace(&search, &content)
                    } else if !search.is_empty() {
                        let file_norm = file_text.replace("\r\n", "\n");
                        let search_norm = search.replace("\r\n", "\n");
                        let content_norm = content.replace("\r\n", "\n");
                        if file_norm.contains(&search_norm) {
                            file_norm.replace(&search_norm, &content_norm)
                        } else if !search.trim().is_empty() && file_text.contains(search.trim()) {
                            file_text.replace(search.trim(), content.trim())
                        } else {
                            println!("  ⚠ edit failed: search target not found in {}", file_path);
                            file_text.clone()
                        }
                    } else {
                        // Empty search on edit -> replacement of file content
                        content.clone()
                    };

                    if updated_content != file_text {
                        let _ = std::fs::write(&resolved_path, updated_content);
                        println!("  ✓ edited file: {}", file_path);
                    }
                }
            }
            "rename" if !rename_to.is_empty() && is_safe_filename(rename_to) => {
                let resolved_rename_to = root.join(rename_to);
                if let Some(parent) = resolved_rename_to.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                let _ = std::fs::rename(&resolved_path, &resolved_rename_to);
                println!("  ✓ renamed file: {} -> {}", file_path, rename_to);
            }
            "delete" => {
                if resolved_path.exists() {
                    if let Err(e) = std::fs::remove_file(&resolved_path) {
                        eprintln!("  ✗ failed to delete file: {}", e);
                    } else {
                        println!("  ✓ deleted file: {}", file_path);
                    }
                } else {
                    println!("  ✓ file already deleted: {}", file_path);
                }
            }
            "append" => {
                if let Ok(file_text) = std::fs::read_to_string(&resolved_path) {
                    let target_search = if !search.is_empty() && file_text.contains(&search) {
                        search.as_str()
                    } else if !search.trim().is_empty() && file_text.contains(search.trim()) {
                        search.trim()
                    } else {
                        ""
                    };

                    let updated_content = if !target_search.is_empty() {
                        if anchor == "up" {
                            let insertion = format!("{}\n{}", content, target_search);
                            file_text.replace(target_search, &insertion)
                        } else {
                            let insertion = format!("{}\n{}", target_search, content);
                            file_text.replace(target_search, &insertion)
                        }
                    } else {
                        if anchor == "up" {
                            format!("{}\n{}", content, file_text)
                        } else {
                            format!("{}\n{}", file_text, content)
                        }
                    };

                    let _ = std::fs::write(&resolved_path, updated_content);
                    println!("  ✓ appended to file (anchor: {}): {}", anchor, file_path);
                } else {
                    if let Some(parent) = resolved_path.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    let _ = std::fs::write(&resolved_path, &content);
                    println!("  ✓ created file via append: {}", file_path);
                }
            }
            _ => {}
        }
    }
    if let Some(ref summary) = file_obj.summary {
        let trimmed = summary.trim();
        if !trimmed.is_empty() {
            if !file_obj.patch.is_empty() {
                println!();
            }
            println!("  › Summary: {}", trimmed);
            println!();
        }
    }
}

pub async fn run(
    task: String,
    provider_opt: Option<String>,
    model_opt: Option<String>,
    session_id: Option<String>,
) -> Result<()> {
    // 1. Safety Guard Validation (Shield)
    let safety = SafetyGuard::new();
    if let Err(err) = safety.validate_intent(&task) {
        println!(
            "\n{} {}",
            crate::ui::truecolor_bold("⚠️ [SECURITY POLICY]:", 255, 107, 53),
            err
        );
        return Ok(());
    }

    let session_id =
        session_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()[..6].to_uppercase());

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
    let context = super::context_assembler::ContextAssembler::assemble(
        &task,
        &config,
        &brain,
        &root,
        None,
        &[],
    )
    .await
    .unwrap_or_else(|_| "(No relevant context found)\n\n".to_string());

    // 4. Initialize LLM
    let threads = brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    init_llm(&brain.provider, &brain.model, threads).await?;

    let spinner = ProgressBar::new_spinner();
    spinner.enable_steady_tick(std::time::Duration::from_millis(80));

    let user_content = format!("{}\nUser request: {}", context, task);
    let prompt = build_prompt(&user_content, &session_id);

    // Use the max_context defined in the brain configuration, defaulting to a provider-aware fallback
    let max_context = if brain.provider == "local" {
        4096 // Safe default VRAM budget for local inference
    } else {
        1000000 // Modern default for cloud APIs (OpenAI, Gemini, Anthropic, etc.)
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
        system: Some(
            uneven_core::infrastructure::security::laws::get_context("dde")
                .replace("{session_id}", &session_id),
        ),
        history: None,
    };

    let start_time = std::time::Instant::now();

    let res = match infer_with_params_streaming(&prompt, &params, move |_token| {}).await {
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

    // Response Censorship Check
    let answer = safety.sanitize_response(&res.content);

    // 4. Convert the AI's JSON response to a `FileObject` and apply the file actions
    if let Some(file_obj) = file_object(&answer, &session_id) {
        if !file_obj.patch.is_empty() {
            println!(
                "{} {}",
                truecolor("  › ", 168, 200, 255),
                truecolor("Applying file actions:", 107, 122, 150)
            );
            file_action(&root, &file_obj);
            println!();
        } else {
            println!(
                "{}",
                truecolor("  › The LLM returned an empty patch set.", 107, 122, 150)
            );
        }
    } else {
        println!(
            "{}",
            truecolor(
                "  › The LLM did not declare any valid JSON files.",
                107,
                122,
                150
            )
        );
        println!(
            "{}",
            truecolor(
                "  › Try: \"create a file called index.html with a login form\"",
                107,
                122,
                150
            )
        );
        println!();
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
                res.tokens_used,
                format_duration(elapsed),
                cost,
                saved
            ),
            107,
            122,
            150
        )
    );
    println!();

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

    use std::path::Path;

    #[test]
    fn test_file_object_create() {
        let response = r#"{
            "file": {
                "session_id": "ABC123",
                "patch": [
                    {
                        "path": "src/index.js",
                        "mode": "create",
                        "content": "console.log('hello');\nconst x = 42;"
                    }
                ]
            }
        }"#;

        let parsed = file_object(response, "ABC123").expect("Should parse valid JSON");
        assert_eq!(parsed.session_id, "ABC123");
        assert_eq!(parsed.patch.len(), 1);
        assert_eq!(parsed.patch[0].path, "src/index.js");
        assert_eq!(parsed.patch[0].mode, "create");
        assert!(parsed.patch[0].content.contains("console.log('hello');"));
    }

    #[test]
    fn test_file_object_edit() {
        let response = r#"{
            "file": {
                "session_id": "XYZ789",
                "patch": [
                    {
                        "path": "src/main.rs",
                        "mode": "edit",
                        "search": "old_code();",
                        "content": "new_code();"
                    }
                ]
            }
        }"#;

        let parsed = file_object(response, "XYZ789").expect("Should parse valid JSON");
        assert_eq!(parsed.patch.len(), 1);
        assert_eq!(parsed.patch[0].mode, "edit");
        assert_eq!(parsed.patch[0].search, "old_code();");
        assert_eq!(parsed.patch[0].content, "new_code();");
    }

    #[test]
    fn test_file_object_append_up_down() {
        let response = r#"{
            "file": {
                "session_id": "INS123",
                "patch": [
                    {
                        "path": "src/main.rs",
                        "mode": "append",
                        "anchor": "up",
                        "search": "fn main() { }",
                        "content": "// Initialize config"
                    },
                    {
                        "path": "src/main.rs",
                        "mode": "append",
                        "anchor": "down",
                        "search": "fn main() { }",
                        "content": "println!(\"Hello!\");"
                    }
                ]
            }
        }"#;

        let parsed = file_object(response, "INS123").expect("Should parse valid JSON");
        assert_eq!(parsed.patch.len(), 2);

        assert_eq!(parsed.patch[0].anchor, "up");
        assert_eq!(parsed.patch[0].content, "// Initialize config");

        assert_eq!(parsed.patch[1].anchor, "down");
        assert_eq!(parsed.patch[1].content, "println!(\"Hello!\");");
    }

    #[test]
    fn test_file_object_delete() {
        let response = r#"{
            "file": {
                "session_id": "DEL001",
                "patch": [
                    {
                        "path": "src/old.rs",
                        "mode": "delete"
                    }
                ]
            }
        }"#;

        let parsed = file_object(response, "DEL001").expect("Should parse valid JSON");
        assert_eq!(parsed.patch.len(), 1);
        assert_eq!(parsed.patch[0].path, "src/old.rs");
        assert_eq!(parsed.patch[0].mode, "delete");
    }

    #[test]
    fn test_file_object_rename() {
        let response = r#"{
            "file": {
                "session_id": "REN001",
                "patch": [
                    {
                        "path": "src/old_name.rs",
                        "mode": "rename",
                        "rename_to": "src/new_name.rs"
                    }
                ]
            }
        }"#;

        let parsed = file_object(response, "REN001").expect("Should parse valid JSON");
        assert_eq!(parsed.patch.len(), 1);
        assert_eq!(parsed.patch[0].path, "src/old_name.rs");
        assert_eq!(parsed.patch[0].rename_to, "src/new_name.rs");
    }

    #[test]
    fn test_file_object_fallback_session_id() {
        let response = r#"{
            "file": {
                "session_id": "",
                "patch": [
                    {
                        "path": "src/main.rs",
                        "mode": "delete"
                    }
                ]
            }
        }"#;

        let parsed = file_object(response, "FALLBACK123").expect("Should parse valid JSON");
        assert_eq!(parsed.session_id, "FALLBACK123");
    }

    #[test]
    fn test_file_object_invalid_json() {
        let response = "This is plain text response with no JSON";
        let parsed = file_object(response, "ABC123");
        assert!(parsed.is_none());
    }

    #[test]
    fn test_clean_code_fence() {
        assert_eq!(
            clean_code_fence("```rust\nfn main() {}\n```"),
            "fn main() {}"
        );
        assert_eq!(
            clean_code_fence("```javascript\nconsole.log('test');\n```"),
            "console.log('test');"
        );
        assert_eq!(
            clean_code_fence("```\nlet x = 42;\n```"),
            "let x = 42;"
        );
        assert_eq!(clean_code_fence("`const y = 10;`"), "const y = 10;");
        assert_eq!(clean_code_fence("raw_code();"), "raw_code();");
    }

    #[test]
    fn test_file_object_markdown_create() {
        let response = r#"
Here is the code to create the component:

### File: `src/components/card.rs`
**Action**: `create`

```rust
pub struct Card {
    pub title: String,
}
```

## Summary
Created Card component
"#;
        let parsed = file_object(response, "MD_001").expect("Should parse Markdown create action");
        assert_eq!(parsed.session_id, "MD_001");
        assert_eq!(parsed.patch.len(), 1);
        assert_eq!(parsed.patch[0].path, "src/components/card.rs");
        assert_eq!(parsed.patch[0].mode, "create");
        assert!(parsed.patch[0].content.contains("pub struct Card"));
        assert!(!parsed.patch[0].content.contains("```"));
    }

    #[test]
    fn test_file_object_markdown_edit_search_replace() {
        let response = r#"
### File: `src/main.rs`
**Action**: `edit`

```rust
<<<<<<< SEARCH
fn old_calc() -> i32 {
    0
}
=======
fn old_calc() -> i32 {
    42
}
>>>>>>> REPLACE
```
"#;
        let parsed = file_object(response, "MD_002").expect("Should parse Markdown edit action");
        assert_eq!(parsed.patch.len(), 1);
        assert_eq!(parsed.patch[0].path, "src/main.rs");
        assert_eq!(parsed.patch[0].mode, "edit");
        assert_eq!(parsed.patch[0].search, "fn old_calc() -> i32 {\n    0\n}");
        assert_eq!(parsed.patch[0].content, "fn old_calc() -> i32 {\n    42\n}");
    }

    #[test]
    fn test_file_object_markdown_append() {
        let response = r#"
### File: `src/lib.rs`
**Action**: `append` (anchor: `down`)

```rust
<<<<<<< ANCHOR
pub mod parser;
=======
pub mod lexer;
>>>>>>> REPLACE
```
"#;
        let parsed = file_object(response, "MD_003").expect("Should parse Markdown append action");
        assert_eq!(parsed.patch.len(), 1);
        assert_eq!(parsed.patch[0].path, "src/lib.rs");
        assert_eq!(parsed.patch[0].mode, "append");
        assert_eq!(parsed.patch[0].anchor, "down");
        assert_eq!(parsed.patch[0].search, "pub mod parser;");
        assert_eq!(parsed.patch[0].content, "pub mod lexer;");
    }

    #[test]
    fn test_file_object_markdown_delete_and_rename() {
        let response = r#"
### File: `src/old.rs`
**Action**: `delete`

### File: `src/v1.rs`
**Action**: `rename` -> `src/v2.rs`
"#;
        let parsed = file_object(response, "MD_004").expect("Should parse Markdown delete and rename");
        assert_eq!(parsed.patch.len(), 2);
        assert_eq!(parsed.patch[0].path, "src/old.rs");
        assert_eq!(parsed.patch[0].mode, "delete");

        assert_eq!(parsed.patch[1].path, "src/v1.rs");
        assert_eq!(parsed.patch[1].mode, "rename");
        assert_eq!(parsed.patch[1].rename_to, "src/v2.rs");
    }

    #[test]
    fn test_is_safe_filename() {
        assert!(is_safe_filename("src/app.ts"));
        assert!(is_safe_filename("index.js"));
        assert!(is_safe_filename("Cargo.toml"));

        assert!(!is_safe_filename("/etc/passwd"));
        assert!(!is_safe_filename("../outside.ts"));
        assert!(!is_safe_filename("src/../../outside.ts"));
        assert!(!is_safe_filename(r"src\..\..\outside.ts"));
    }

    #[test]
    fn test_is_safe_path_internal() {
        let root = Path::new("/home/user/project");
        let external = Path::new("/home/user/other");

        assert!(is_safe_path_internal("src/main.rs", root, Some(external)));
        assert!(is_safe_path_internal(
            "/home/user/project/src/main.rs",
            root,
            Some(external)
        ));

        assert!(is_safe_path_internal(
            "../other/src/lib.rs",
            root,
            Some(external)
        ));
        assert!(is_safe_path_internal(
            "/home/user/other/src/lib.rs",
            root,
            Some(external)
        ));

        assert!(!is_safe_path_internal("/etc/passwd", root, Some(external)));
        assert!(!is_safe_path_internal(
            "../outside/src/lib.rs",
            root,
            Some(external)
        ));
        assert!(!is_safe_path_internal(
            "../../etc/passwd",
            root,
            Some(external)
        ));
    }
}
