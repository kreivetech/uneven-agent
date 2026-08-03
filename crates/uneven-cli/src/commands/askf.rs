use crate::ui::truecolor;
use anyhow::Result;
use indicatif::ProgressBar;
use serde::{Deserialize, Serialize};
use std::path::Path;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::llm::{
    infer_with_params_streaming, init as init_llm, InferParams,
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

Remember to strictly use:
## JSON Output Schema
For this session, the unique ID is: {session_id}.
All file actions MUST be returned EXCLUSIVELY as a valid JSON object following this schema:

{{

  "file": {{
    "session_id": "{session_id}",
    "summary": "<Concise explanation describing the actions taken>",
    "patch": [
      {{
        "path": "<relative_path>",
        "mode": "<create|edit|append|delete|rename>",
        "anchor": "<up|down>",
        "search": "exact code to find or anchor, with \\n for line breaks",
        "content": "new content or replacement code, with \\n for line breaks",
        "rename_to": "<new_relative_path_if_mode_is_rename>"
      }}
    ]
  }}
}}

User request: {user_request}
"#
    )
}

/// Convert the AI's JSON response to a `FileObject` and ensure the `session_id` is set
pub fn file_object(response: &str, session_id: &str) -> Option<FileObject> {
    // Try to parse the response as a `ResponsePayload`
    if let Ok(payload) = serde_json::from_str::<ResponsePayload>(response) {
        return finalize(payload, session_id);
    }

    // Extract the content inside code markers (```json ... ``` or ``` ... ```)
    let json_str = extract_balanced_json(response)?;
    let payload = serde_json::from_str::<ResponsePayload>(&json_str).ok()?;
    finalize(payload, session_id)
}

/// Finalizes the file object by setting the session ID if it is empty.
fn finalize(payload: ResponsePayload, session_id: &str) -> Option<FileObject> {
    let mut file_obj = payload.file;
    if file_obj.session_id.is_empty() {
        file_obj.session_id = session_id.to_string();
    }
    Some(file_obj)
}

/// Extracts a balanced JSON string from the given text.
pub fn extract_balanced_json(text: &str) -> Option<String> {
    let start = text.find('{')?;
    let bytes = text.as_bytes();

    let mut depth = 0i32;
    let mut in_string = false;
    let mut escaped = false;

    for (i, &b) in bytes[start..].iter().enumerate() {
        let c = b as char;

        if in_string {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }

        match c {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(text[start..start + i + 1].to_string());
                }
            }
            _ => {}
        }
    }

    None
}

/// Apply the file actions to disk
pub fn file_action(root: &Path, file_obj: &FileObject) {
    for patch in &file_obj.patch {
        let file_path = &patch.path;
        if file_path.is_empty() || !is_safe_filename(file_path) {
            continue;
        }

        let resolved_path = root.join(file_path);
        let content = &patch.content;
        let search = &patch.search;
        let rename_to = &patch.rename_to;
        let anchor = &patch.anchor;

        backup_to_obsolete(root, &resolved_path, file_path);

        match patch.mode.as_str() {
            "create" => {
                let _ = std::fs::write(&resolved_path, content);
                println!("  ✓ created file: {}", file_path);
            }
            "edit" => {
                if let Ok(file_text) = std::fs::read_to_string(&resolved_path) {
                    let updated_content = file_text.replace(search, content);
                    let _ = std::fs::write(&resolved_path, updated_content);
                    println!("  ✓ edited file: {}", file_path);
                }
            }
            "rename" if !rename_to.is_empty() && is_safe_filename(rename_to) => {
                let resolved_rename_to = root.join(rename_to);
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
                    let updated_content = if !search.is_empty() && file_text.contains(search) {
                        if anchor == "up" {
                            let insertion = format!("{}\n{}", content, search);
                            file_text.replace(search, &insertion)
                        } else {
                            let insertion = format!("{}\n{}", search, content);
                            file_text.replace(search, &insertion)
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
                    // If the file does not exist, create a new one
                    let _ = std::fs::write(&resolved_path, content);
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
