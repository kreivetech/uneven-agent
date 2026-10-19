use crate::infrastructure::config::loader;
use crate::infrastructure::llm::inference::response_payload::extract_balanced_json;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PatchActionKind {
    Created(String),
    Edited(String),
    Renamed { from: String, to: String },
    Deleted(String),
    Appended { path: String, anchor: String },
    Failed { path: String, reason: String },
    SkippedUnsafe(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PatchActionResult {
    pub path: String,
    pub kind: PatchActionKind,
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

pub fn backup_to_obsolete(root: &Path, file_path: &Path, relative_filename: &str) {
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
        if let Some(without_closing) = trimmed_end.strip_suffix("```") {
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

    // Fallback: unified diff syntax (- / + or -- / ++)
    let lines: Vec<&str> = block.lines().collect();
    let has_minus = lines.iter().any(|l| l.starts_with("- ") || l.starts_with("--"));
    let has_plus = lines.iter().any(|l| l.starts_with("+ ") || l.starts_with("++"));

    if has_minus || has_plus {
        let mut search_lines = Vec::new();
        let mut replace_lines = Vec::new();

        for line in lines {
            if let Some(stripped) = line.strip_prefix("--") {
                search_lines.push(stripped.trim_start());
            } else if let Some(stripped) = line.strip_prefix("++") {
                replace_lines.push(stripped.trim_start());
            } else if let Some(stripped) = line.strip_prefix("- ") {
                search_lines.push(stripped);
            } else if let Some(stripped) = line.strip_prefix("+ ") {
                replace_lines.push(stripped);
            } else if let Some(stripped) = line.strip_prefix("  ") {
                search_lines.push(stripped);
                replace_lines.push(stripped);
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

/// Converts search/replace block into a clean unified diff string (- and + lines)
pub fn convert_search_replace_to_unified_diff(search: &str, replace: &str) -> String {
    let search_lines: Vec<&str> = search.lines().collect();
    let replace_lines: Vec<&str> = replace.lines().collect();

    let mut prefix_len = 0;
    while prefix_len < search_lines.len()
        && prefix_len < replace_lines.len()
        && search_lines[prefix_len] == replace_lines[prefix_len]
    {
        prefix_len += 1;
    }

    let mut suffix_len = 0;
    while suffix_len < (search_lines.len() - prefix_len)
        && suffix_len < (replace_lines.len() - prefix_len)
        && search_lines[search_lines.len() - 1 - suffix_len] == replace_lines[replace_lines.len() - 1 - suffix_len]
    {
        suffix_len += 1;
    }

    let search_mid = &search_lines[prefix_len..search_lines.len() - suffix_len];
    let replace_mid = &replace_lines[prefix_len..replace_lines.len() - suffix_len];

    let mut diff = Vec::new();

    let ctx_pre_start = if prefix_len > 2 { prefix_len - 2 } else { 0 };
    for line in &search_lines[ctx_pre_start..prefix_len] {
        diff.push(format!("  {}", line));
    }

    for line in search_mid {
        diff.push(format!("- {}", line));
    }
    for line in replace_mid {
        diff.push(format!("+ {}", line));
    }

    let suf_start = search_lines.len() - suffix_len;
    let suf_end = (suf_start + 2).min(search_lines.len());
    for line in &search_lines[suf_start..suf_end] {
        diff.push(format!("  {}", line));
    }

    diff.join("\n")
}

/// Cleans raw machine patch instructions (SEARCH/REPLACE markers, Action headers) from AI response
/// to present a clean human-readable conversation proposal in chat.
pub fn clean_chat_proposal(response: &str) -> String {
    let lines: Vec<&str> = response.lines().collect();
    let mut cleaned_lines = Vec::new();
    let mut i = 0;

    let mut current_file: Option<String> = None;
    let mut current_action = String::new();

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        // Check for File header
        if (trimmed.starts_with('#') || trimmed.starts_with("**File") || trimmed.starts_with("File:"))
            && let Some(path) = extract_file_path_from_header(trimmed)
        {
            current_file = Some(path);
            current_action = "create".to_string();
            i += 1;
            continue;
        }

        // Check for Action line
        if trimmed.to_lowercase().starts_with("action:") || trimmed.to_lowercase().starts_with("**action**:") {
            let lower = trimmed.to_lowercase();
            if lower.contains("create") {
                current_action = "create".to_string();
            } else if lower.contains("edit") {
                current_action = "edit".to_string();
            } else if lower.contains("delete") {
                current_action = "delete".to_string();
                if let Some(ref path) = current_file {
                    cleaned_lines.push(format!("#### 🗑️ `{}` *(Exclusão)*", path));
                    current_file = None;
                }
            } else if lower.contains("rename") {
                current_action = "rename".to_string();
                if let Some(target) = extract_rename_target(trimmed)
                    && let Some(ref path) = current_file
                {
                    cleaned_lines.push(format!("#### 🔄 `{}` → `{}`", path, target));
                    current_file = None;
                }
            }
            i += 1;
            continue;
        }

        // Check for code fence
        if trimmed.starts_with("```") {
            let lang = trimmed.trim_start_matches('`').trim();
            let mut block_lines = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                block_lines.push(lines[i]);
                i += 1;
            }
            let block = block_lines.join("\n");

            if block.contains("<<<<<<< SEARCH") && block.contains("=======") && block.contains(">>>>>>> REPLACE") {
                let (search, replace) = parse_search_replace_block(&block);
                let diff_content = convert_search_replace_to_unified_diff(&search, &replace);

                if let Some(ref path) = current_file {
                    cleaned_lines.push(format!("#### 📄 `{}`", path));
                    current_file = None;
                }
                cleaned_lines.push("```diff".to_string());
                cleaned_lines.push(diff_content);
                cleaned_lines.push("```".to_string());
            } else if let Some(ref path) = current_file {
                if current_action == "create" {
                    cleaned_lines.push(format!("#### 📄 `{}` *(Novo arquivo)*", path));
                } else {
                    cleaned_lines.push(format!("#### 📄 `{}`", path));
                }
                let fence_lang = if lang.is_empty() { "text" } else { lang };
                cleaned_lines.push(format!("```{}", fence_lang));
                cleaned_lines.push(block);
                cleaned_lines.push("```".to_string());
                current_file = None;
            } else {
                let fence_lang = if lang.is_empty() { "" } else { lang };
                cleaned_lines.push(format!("```{}", fence_lang));
                cleaned_lines.push(block);
                cleaned_lines.push("```".to_string());
            }

            i += 1;
            continue;
        }

        cleaned_lines.push(line.to_string());
        i += 1;
    }

    cleaned_lines.join("\n")
}

/// Searches for target content in a file using normalized line-by-line fuzzy matching
/// to withstand indentation, whitespace, and newline discrepancies.
pub fn fuzzy_replace_search(file_text: &str, search: &str, content: &str) -> Option<String> {
    if search.trim().is_empty() {
        return None;
    }

    let file_norm = file_text.replace("\r\n", "\n");
    let search_norm = search.replace("\r\n", "\n");
    let content_norm = content.replace("\r\n", "\n");

    let file_lines: Vec<&str> = file_norm.lines().collect();
    let search_lines: Vec<&str> = search_norm.lines().collect();

    // 1. Trimmed line-by-line slice matching
    let trimmed_search: Vec<&str> = search_lines.iter().map(|l| l.trim()).collect();
    let first_non_empty = trimmed_search.iter().position(|l| !l.is_empty())?;
    let last_non_empty = trimmed_search.iter().rposition(|l| !l.is_empty())?;
    let core_search = &trimmed_search[first_non_empty..=last_non_empty];

    if core_search.is_empty() {
        return None;
    }

    let search_len = core_search.len();
    if file_lines.len() >= search_len {
        for i in 0..=(file_lines.len() - search_len) {
            let mut matches = true;
            for k in 0..search_len {
                if file_lines[i + k].trim() != core_search[k] {
                    matches = false;
                    break;
                }
            }

            if matches {
                let start_idx = i;
                let end_idx = i + search_len;

                let mut result_lines = Vec::new();
                result_lines.extend_from_slice(&file_lines[..start_idx]);
                result_lines.push(&content_norm);
                result_lines.extend_from_slice(&file_lines[end_idx..]);

                return Some(result_lines.join("\n"));
            }
        }
    }

    // 2. Non-empty line sequence matching (ignoring blank line disparities)
    let non_empty_search: Vec<&str> = search_lines
        .iter()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();

    if !non_empty_search.is_empty() {
        let file_non_empty_indices: Vec<(usize, &str)> = file_lines
            .iter()
            .enumerate()
            .map(|(idx, l)| (idx, l.trim()))
            .filter(|(_, l)| !l.is_empty())
            .collect();

        if file_non_empty_indices.len() >= non_empty_search.len() {
            let nes_len = non_empty_search.len();
            for i in 0..=(file_non_empty_indices.len() - nes_len) {
                let mut matches = true;
                for k in 0..nes_len {
                    if file_non_empty_indices[i + k].1 != non_empty_search[k] {
                        matches = false;
                        break;
                    }
                }

                if matches {
                    let start_line = file_non_empty_indices[i].0;
                    let end_line = file_non_empty_indices[i + nes_len - 1].0 + 1;

                    let mut result_lines = Vec::new();
                    result_lines.extend_from_slice(&file_lines[..start_line]);
                    result_lines.push(&content_norm);
                    result_lines.extend_from_slice(&file_lines[end_line..]);

                    return Some(result_lines.join("\n"));
                }
            }
        }
    }

    None
}

/// Parses markdown file actions (File: ..., Action: ..., ```lang ... ``` blocks)
pub fn parse_markdown_patches(response: &str, session_id: &str) -> Option<FileObject> {
    let mut patches = Vec::new();
    let mut current_path: Option<String> = None;
    let mut current_mode = "create".to_string();
    let mut current_anchor = String::new();
    let mut summary = None;

    let lines: Vec<&str> = response.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i].trim();

        // Check for Summary
        if line.to_lowercase().starts_with("### summary") || line.to_lowercase().starts_with("**summary**:") || line.to_lowercase().starts_with("summary:") {
            let sum_text = if let Some((_, text)) = line.split_once(':') {
                text.trim().to_string()
            } else if i + 1 < lines.len() && !lines[i + 1].trim().starts_with('#') {
                i += 1;
                lines[i].trim().to_string()
            } else {
                String::new()
            };
            if !sum_text.is_empty() {
                summary = Some(sum_text);
            }
        }

        // Check for File header
        if (line.starts_with('#') || line.starts_with("**File") || line.starts_with("File:"))
            && let Some(path) = extract_file_path_from_header(line) {
                current_path = Some(path);
                current_mode = "create".to_string();
                current_anchor = String::new();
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
                if let Some(target) = extract_rename_target(line)
                    && let Some(ref path) = current_path {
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

        // Check for Code fence
        if line.starts_with("```") {
            let mut block_lines = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                block_lines.push(lines[i]);
                i += 1;
            }
            let block = block_lines.join("\n");

            if let Some(ref path) = current_path {
                let has_diff = block.contains("<<<<<<< SEARCH")
                    || (block.lines().any(|l| l.starts_with("- ") || l.starts_with("--"))
                        && block.lines().any(|l| l.starts_with("+ ") || l.starts_with("++")));
                let effective_mode = if current_mode == "create" && has_diff {
                    "edit"
                } else {
                    current_mode.as_str()
                };

                match effective_mode {
                    "create" => {
                        patches.push(PatchObj {
                            path: path.clone(),
                            mode: "create".to_string(),
                            anchor: String::new(),
                            search: String::new(),
                            content: block,
                            rename_to: String::new(),
                        });
                    }
                    "edit" => {
                        let (search, replace) = parse_search_replace_block(&block);
                        patches.push(PatchObj {
                            path: path.clone(),
                            mode: "edit".to_string(),
                            anchor: String::new(),
                            search,
                            content: replace,
                            rename_to: String::new(),
                        });
                    }
                    "append" => {
                        let (anchor_code, insert_code) = parse_anchor_block(&block);
                        let anchor_dir = if current_anchor.is_empty() {
                            "down".to_string()
                        } else {
                            current_anchor.clone()
                        };
                        patches.push(PatchObj {
                            path: path.clone(),
                            mode: "append".to_string(),
                            anchor: anchor_dir,
                            search: anchor_code,
                            content: insert_code,
                            rename_to: String::new(),
                        });
                    }
                    _ => {}
                }
                current_path = None;
                current_mode = "create".to_string();
                current_anchor = String::new();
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
    if let Some(file_obj) = parse_markdown_patches(response, session_id)
        && !file_obj.patch.is_empty() {
            return Some(file_obj);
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
    if let Some(json_str) = extract_balanced_json(response)
        && let Ok(payload) = serde_json::from_str::<ResponsePayload>(&json_str) {
            return finalize(payload, session_id);
        }
    if let Some(json_str) = extract_balanced_json(&stripped)
        && let Ok(payload) = serde_json::from_str::<ResponsePayload>(&json_str) {
            return finalize(payload, session_id);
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

/// Applies all file actions to disk atomically with automatic backup to `.uneven/obsolete`.
pub fn apply_file_actions(root: &Path, file_obj: &FileObject) -> Vec<PatchActionResult> {
    let mut results = Vec::new();

    for patch in &file_obj.patch {
        let file_path = &patch.path;
        if file_path.is_empty() || !is_safe_filename(file_path) {
            results.push(PatchActionResult {
                path: file_path.clone(),
                kind: PatchActionKind::SkippedUnsafe(file_path.clone()),
            });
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
                match std::fs::write(&resolved_path, &content) {
                    Ok(_) => results.push(PatchActionResult {
                        path: file_path.clone(),
                        kind: PatchActionKind::Created(file_path.clone()),
                    }),
                    Err(e) => results.push(PatchActionResult {
                        path: file_path.clone(),
                        kind: PatchActionKind::Failed {
                            path: file_path.clone(),
                            reason: e.to_string(),
                        },
                    }),
                }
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
                        } else if let Some(fuzzy_replaced) = fuzzy_replace_search(&file_text, &search, &content) {
                            fuzzy_replaced
                        } else {
                            results.push(PatchActionResult {
                                path: file_path.clone(),
                                kind: PatchActionKind::Failed {
                                    path: file_path.clone(),
                                    reason: "search target not found in file".to_string(),
                                },
                            });
                            continue;
                        }
                    } else {
                        content.clone()
                    };

                    if updated_content != file_text {
                        match std::fs::write(&resolved_path, updated_content) {
                            Ok(_) => results.push(PatchActionResult {
                                path: file_path.clone(),
                                kind: PatchActionKind::Edited(file_path.clone()),
                            }),
                            Err(e) => results.push(PatchActionResult {
                                path: file_path.clone(),
                                kind: PatchActionKind::Failed {
                                    path: file_path.clone(),
                                    reason: e.to_string(),
                                },
                            }),
                        }
                    } else {
                        results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Edited(file_path.clone()),
                        });
                    }
                } else {
                    // Self-healing: if file does not exist to edit, create it with content
                    if let Some(parent) = resolved_path.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    match std::fs::write(&resolved_path, &content) {
                        Ok(_) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Created(file_path.clone()),
                        }),
                        Err(e) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Failed {
                                path: file_path.clone(),
                                reason: format!("file did not exist to edit, and fallback creation failed: {}", e),
                            },
                        }),
                    }
                }
            }
            "rename" if !rename_to.is_empty() && is_safe_filename(rename_to) => {
                let resolved_rename_to = root.join(rename_to);
                if let Some(parent) = resolved_rename_to.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                match std::fs::rename(&resolved_path, &resolved_rename_to) {
                    Ok(_) => results.push(PatchActionResult {
                        path: file_path.clone(),
                        kind: PatchActionKind::Renamed {
                            from: file_path.clone(),
                            to: rename_to.clone(),
                        },
                    }),
                    Err(e) => results.push(PatchActionResult {
                        path: file_path.clone(),
                        kind: PatchActionKind::Failed {
                            path: file_path.clone(),
                            reason: e.to_string(),
                        },
                    }),
                }
            }
            "delete" => {
                if resolved_path.exists() {
                    match std::fs::remove_file(&resolved_path) {
                        Ok(_) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Deleted(file_path.clone()),
                        }),
                        Err(e) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Failed {
                                path: file_path.clone(),
                                reason: e.to_string(),
                            },
                        }),
                    }
                } else {
                    results.push(PatchActionResult {
                        path: file_path.clone(),
                        kind: PatchActionKind::Deleted(file_path.clone()),
                    });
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

                    match std::fs::write(&resolved_path, updated_content) {
                        Ok(_) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Appended {
                                path: file_path.clone(),
                                anchor: anchor.clone(),
                            },
                        }),
                        Err(e) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Failed {
                                path: file_path.clone(),
                                reason: e.to_string(),
                            },
                        }),
                    }
                } else {
                    if let Some(parent) = resolved_path.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    match std::fs::write(&resolved_path, &content) {
                        Ok(_) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Created(file_path.clone()),
                        }),
                        Err(e) => results.push(PatchActionResult {
                            path: file_path.clone(),
                            kind: PatchActionKind::Failed {
                                path: file_path.clone(),
                                reason: e.to_string(),
                            },
                        }),
                    }
                }
            }
            _ => {}
        }
    }

    results
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_clean_code_fence() {
        assert_eq!(clean_code_fence("```rust\nfn main() {}\n```"), "fn main() {}");
        assert_eq!(clean_code_fence("`foo.rs`"), "foo.rs");
        assert_eq!(clean_code_fence("plain text"), "plain text");
    }

    #[test]
    fn test_parse_markdown_patches_create_and_edit() {
        let text = r#"
### Summary: Added user model and updated routes

### File: src/models/user.rs
**Action**: `create`

```rust
pub struct User {
    pub id: u64,
}
```

### File: src/routes.rs
**Action**: `edit`

```rust
<<<<<<< SEARCH
// routes
=======
// new routes
>>>>>>> REPLACE
```
"#;
        let file_obj = parse_markdown_patches(text, "test_sess").expect("Should parse patches");
        assert_eq!(file_obj.patch.len(), 2);
        assert_eq!(file_obj.patch[0].path, "src/models/user.rs");
        assert_eq!(file_obj.patch[0].mode, "create");
        assert_eq!(file_obj.patch[1].path, "src/routes.rs");
        assert_eq!(file_obj.patch[1].mode, "edit");
        assert_eq!(file_obj.patch[1].search, "// routes");
        assert_eq!(file_obj.patch[1].content, "// new routes");
    }

    #[test]
    fn test_apply_file_actions_create_edit_delete() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        let file_obj = FileObject {
            session_id: "test".to_string(),
            summary: Some("test actions".to_string()),
            patch: vec![
                PatchObj {
                    path: "hello.txt".to_string(),
                    mode: "create".to_string(),
                    anchor: String::new(),
                    search: String::new(),
                    content: "hello world".to_string(),
                    rename_to: String::new(),
                },
            ],
        };

        let results = apply_file_actions(root, &file_obj);
        assert_eq!(results.len(), 1);
        assert_eq!(std::fs::read_to_string(root.join("hello.txt")).unwrap(), "hello world");

        // Edit
        let edit_obj = FileObject {
            session_id: "test".to_string(),
            summary: None,
            patch: vec![
                PatchObj {
                    path: "hello.txt".to_string(),
                    mode: "edit".to_string(),
                    anchor: String::new(),
                    search: "world".to_string(),
                    content: "rust".to_string(),
                    rename_to: String::new(),
                },
            ],
        };
        let edit_results = apply_file_actions(root, &edit_obj);
        assert_eq!(edit_results.len(), 1);
        assert_eq!(std::fs::read_to_string(root.join("hello.txt")).unwrap(), "hello rust");

        // Delete
        let delete_obj = FileObject {
            session_id: "test".to_string(),
            summary: None,
            patch: vec![
                PatchObj {
                    path: "hello.txt".to_string(),
                    mode: "delete".to_string(),
                    anchor: String::new(),
                    search: String::new(),
                    content: String::new(),
                    rename_to: String::new(),
                },
            ],
        };
        let del_results = apply_file_actions(root, &delete_obj);
        assert_eq!(del_results.len(), 1);
        assert!(!root.join("hello.txt").exists());
    }

    #[test]
    fn test_fuzzy_replace_search_indentation_variance() {
        let original = "fn calculate() {\n    let a = 10;\n    let b = 20;\n    a + b\n}";
        // Search has 2-space indentation instead of 4
        let search = "  let a = 10;\n  let b = 20;";
        let replacement = "    let a = 100;\n    let b = 200;";

        let result = fuzzy_replace_search(original, search, replacement).expect("Should match fuzzy");
        assert!(result.contains("let a = 100;"));
        assert!(result.contains("let b = 200;"));
        assert!(!result.contains("let a = 10;"));
    }

    #[test]
    fn test_apply_file_actions_self_healing_missing_edit() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        // Target file does not exist yet
        let edit_missing = FileObject {
            session_id: "test".to_string(),
            summary: None,
            patch: vec![PatchObj {
                path: "brand_new.rs".to_string(),
                mode: "edit".to_string(),
                anchor: String::new(),
                search: "some search".to_string(),
                content: "pub fn hello() {}".to_string(),
                rename_to: String::new(),
            }],
        };

        let results = apply_file_actions(root, &edit_missing);
        assert_eq!(results.len(), 1);
        assert!(matches!(results[0].kind, PatchActionKind::Created(_)));
        assert_eq!(
            std::fs::read_to_string(root.join("brand_new.rs")).unwrap(),
            "pub fn hello() {}"
        );
    }

    #[test]
    fn test_clean_chat_proposal_formatting() {
        let raw = r#"Aqui está a proposta:

### File: src/main.rs
Action: edit
```rust
<<<<<<< SEARCH
    println!("old");
=======
    println!("new");
>>>>>>> REPLACE
```

Tudo pronto!"#;

        let cleaned = clean_chat_proposal(raw);
        assert!(!cleaned.contains("<<<<<<< SEARCH"));
        assert!(!cleaned.contains(">>>>>>> REPLACE"));
        assert!(!cleaned.contains("Action: edit"));
        assert!(cleaned.contains("#### 📄 `src/main.rs`"));
        assert!(cleaned.contains("```diff"));
        assert!(cleaned.contains("-     println!(\"old\");"));
        assert!(cleaned.contains("+     println!(\"new\");"));
        assert!(cleaned.contains("Tudo pronto!"));
    }
}
