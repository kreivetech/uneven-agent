use crate::ui::truecolor;
use anyhow::Result;
use console::style;
use indicatif::{ProgressBar, ProgressStyle};
use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::knowledge::incremental_index::IncrementalIndex;
use uneven_core::infrastructure::llm::{
    infer_with_params_streaming, init as init_llm, InferParams,
};
use uneven_core::infrastructure::security::SafetyGuard;

#[derive(Debug, Clone)]
pub struct SearchReplacePatch {
    pub search: String,
    pub replace: String,
}

#[derive(Debug, Clone)]
pub struct ParsedFile {
    pub filename: String,
    pub content: String,
    pub patches: Vec<SearchReplacePatch>,
    pub is_patch: bool,
    pub delete: bool,
    pub rename_to: Option<String>,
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

    // Resolve relative and absolute paths
    let abs_target = if path.is_absolute() {
        path.to_path_buf()
    } else {
        root.join(path)
    };

    let normalized = normalize_path(&abs_target);
    let norm_root = normalize_path(root);

    // Check if descendant of project root
    if normalized.starts_with(&norm_root) {
        return true;
    }

    // Check if descendant of external project root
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

pub fn build_prompt(user_request: &str, session_id: &str) -> String {
    format!(
        "Remember to strictly use the `file: {{}}` object format for all file actions. Use the unique session ID:
        {}\n\nUser request: {}",
        session_id, user_request
    )
}

pub fn parse_files_with_id(response: &str, session_id: &str) -> Vec<ParsedFile> {
    let mut files = Vec::new();

    let escaped_id = regex::escape(session_id);
    let pattern = format!(
        r#"(?i)FILE_{}:\s*(?:\n)?([^\n]+)\n([\s\S]*?)END_(?:FILE_)?{}"#,
        escaped_id, escaped_id
    );
    let re = match regex::Regex::new(&pattern) {
        Ok(r) => r,
        Err(_) => return files,
    };

    let patch_re =
        regex::Regex::new(r"(?s)<<<<<<< SEARCH\n(.*?)\n=======\n(.*?)\n>>>>>>> REPLACE").unwrap();
    let fence_re = regex::Regex::new(r"(?s)```[\w]*\n(.*?)```").unwrap();

    for cap in re.captures_iter(response) {
        let filename = cap[1].trim().to_string();
        if !is_safe_filename(&filename) {
            continue;
        }

        let raw_content = cap[2].trim();

        if raw_content == "DELETE" {
            files.push(ParsedFile {
                filename,
                content: String::new(),
                patches: Vec::new(),
                is_patch: false,
                delete: true,
                rename_to: None,
            });
        } else if let Some(stripped) = raw_content.strip_prefix("RENAME:") {
            let new_name = stripped.trim().to_string();
            if is_safe_filename(&new_name) {
                files.push(ParsedFile {
                    filename,
                    content: String::new(),
                    patches: Vec::new(),
                    is_patch: false,
                    delete: false,
                    rename_to: Some(new_name),
                });
            }
        } else if raw_content.contains("<<<<<<< SEARCH") && raw_content.contains(">>>>>>> REPLACE")
        {
            let mut patches = Vec::new();
            for pcap in patch_re.captures_iter(raw_content) {
                patches.push(SearchReplacePatch {
                    search: pcap[1].to_string(),
                    replace: pcap[2].to_string(),
                });
            }
            if !patches.is_empty() {
                files.push(ParsedFile {
                    filename,
                    content: String::new(),
                    patches,
                    is_patch: true,
                    delete: false,
                    rename_to: None,
                });
            }
        } else {
            let content = if let Some(fcap) = fence_re.captures(raw_content) {
                fcap[1].to_string()
            } else {
                raw_content.to_string()
            };
            files.push(ParsedFile {
                filename,
                content,
                patches: Vec::new(),
                is_patch: false,
                delete: false,
                rename_to: None,
            });
        }
    }
    files
}

pub fn parse_files(response: &str) -> Vec<ParsedFile> {
    let mut files = Vec::new();
    let patch_re =
        regex::Regex::new(r"(?s)<<<<<<< SEARCH\n(.*?)\n=======\n(.*?)\n>>>>>>> REPLACE").unwrap();
    let fence_re = regex::Regex::new(r"(?s)```[\w]*\n(.*?)```").unwrap();

    // Fallback for any FILE_<id>: <filename>\n([\s\S]*?)END_FILE_<id>
    if let Ok(re) = regex::Regex::new(
        r#"(?i)FILE_[a-zA-Z0-9]{5,6}:\s*(?:\n)?([^\n]+)\n([\s\S]*?)END_(?:FILE_)?[a-zA-Z0-9]{5,6}"#,
    ) {
        for cap in re.captures_iter(response) {
            let filename = cap[1].trim().to_string();
            if is_safe_filename(&filename) {
                let mut raw_content = cap[2].trim();
                if raw_content.starts_with("PATCH") {
                    raw_content = raw_content.strip_prefix("PATCH").unwrap().trim();
                }
                if raw_content == "DELETE" {
                    files.push(ParsedFile {
                        filename,
                        content: String::new(),
                        patches: Vec::new(),
                        is_patch: false,
                        delete: true,
                        rename_to: None,
                    });
                } else if let Some(stripped) = raw_content.strip_prefix("RENAME:") {
                    let new_name = stripped.trim().to_string();
                    if is_safe_filename(&new_name) {
                        files.push(ParsedFile {
                            filename,
                            content: String::new(),
                            patches: Vec::new(),
                            is_patch: false,
                            delete: false,
                            rename_to: Some(new_name),
                        });
                    }
                } else if raw_content.contains("<<<<<<< SEARCH")
                    && raw_content.contains(">>>>>>> REPLACE")
                {
                    let mut patches = Vec::new();
                    for pcap in patch_re.captures_iter(raw_content) {
                        patches.push(SearchReplacePatch {
                            search: pcap[1].to_string(),
                            replace: pcap[2].to_string(),
                        });
                    }
                    if !patches.is_empty() {
                        files.push(ParsedFile {
                            filename,
                            content: String::new(),
                            patches,
                            is_patch: true,
                            delete: false,
                            rename_to: None,
                        });
                    }
                } else {
                    let content = if let Some(fcap) = fence_re.captures(raw_content) {
                        fcap[1].to_string()
                    } else {
                        raw_content.to_string()
                    };
                    files.push(ParsedFile {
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
    if !files.is_empty() {
        return files;
    }

    // Fallback for regular FILE: <filename>\n([\s\S]*?)END_FILE
    if let Ok(re) = regex::Regex::new(r#"(?i)FILE:\s*(?:\n)?([^\n]+)\n([\s\S]*?)END_FILE"#) {
        for cap in re.captures_iter(response) {
            let filename = cap[1].trim().to_string();
            if is_safe_filename(&filename) {
                let raw_content = cap[2].trim();
                if raw_content == "DELETE" {
                    files.push(ParsedFile {
                        filename,
                        content: String::new(),
                        patches: Vec::new(),
                        is_patch: false,
                        delete: true,
                        rename_to: None,
                    });
                } else if let Some(stripped) = raw_content.strip_prefix("RENAME:") {
                    let new_name = stripped.trim().to_string();
                    if is_safe_filename(&new_name) {
                        files.push(ParsedFile {
                            filename,
                            content: String::new(),
                            patches: Vec::new(),
                            is_patch: false,
                            delete: false,
                            rename_to: Some(new_name),
                        });
                    }
                } else if raw_content.contains("<<<<<<< SEARCH")
                    && raw_content.contains(">>>>>>> REPLACE")
                {
                    let mut patches = Vec::new();
                    for pcap in patch_re.captures_iter(raw_content) {
                        patches.push(SearchReplacePatch {
                            search: pcap[1].to_string(),
                            replace: pcap[2].to_string(),
                        });
                    }
                    if !patches.is_empty() {
                        files.push(ParsedFile {
                            filename,
                            content: String::new(),
                            patches,
                            is_patch: true,
                            delete: false,
                            rename_to: None,
                        });
                    }
                } else {
                    let content = if let Some(fcap) = fence_re.captures(raw_content) {
                        fcap[1].to_string()
                    } else {
                        raw_content.to_string()
                    };
                    files.push(ParsedFile {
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
    if !files.is_empty() {
        return files;
    }

    // Code block hints: ```lang\n// path/to/file.ext\n...\n```
    if let Ok(re) = regex::Regex::new(
        r"```(?:\w+)?\n(?:\s*(?://|#|<!--)\s*([a-zA-Z0-9_./\- ]+(?:\.[a-zA-Z0-9]+)?)\s*(?:-->)?\n)([\s\S]*?)```",
    ) {
        for cap in re.captures_iter(response) {
            let filename = cap[1].trim().to_string();
            if is_safe_filename(&filename) {
                let raw_content = &cap[2];
                if raw_content.contains("<<<<<<< SEARCH") && raw_content.contains(">>>>>>> REPLACE")
                {
                    let mut patches = Vec::new();
                    for pcap in patch_re.captures_iter(raw_content) {
                        patches.push(SearchReplacePatch {
                            search: pcap[1].to_string(),
                            replace: pcap[2].to_string(),
                        });
                    }
                    if !patches.is_empty() {
                        files.push(ParsedFile {
                            filename,
                            content: String::new(),
                            patches,
                            is_patch: true,
                            delete: false,
                            rename_to: None,
                        });
                    }
                } else {
                    files.push(ParsedFile {
                        filename,
                        content: raw_content.to_string(),
                        patches: Vec::new(),
                        is_patch: false,
                        delete: false,
                        rename_to: None,
                    });
                }
            }
        }
    }
    files
}

/// Parse the new object-based file format: file: { session_id: ..., filename: ..., ... }
pub fn parse_file_objects(response: &str, session_id: &str) -> Vec<ParsedFile> {
    let mut files = Vec::new();

    // Match each `file: {` ... `}` block
    // We use a brace-depth counter to find the matching closing brace
    let marker = "file: {";
    let mut search_start = 0;
    while let Some(pos) = response[search_start..].find(marker) {
        let abs_pos = search_start + pos;
        let brace_start = abs_pos + marker.len() - 1; // position of the opening '{'
        
        // Find matching closing brace using depth counting
        let mut depth = 1;
        let mut end_pos = None;
        let bytes = response.as_bytes();
        let mut i = brace_start + 1;
        while i < bytes.len() {
            match bytes[i] {
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        end_pos = Some(i);
                        break;
                    }
                }
                _ => {}
            }
            i += 1;
        }

        let end = match end_pos {
            Some(e) => e,
            None => {
                search_start = abs_pos + marker.len();
                continue;
            }
        };

        let block_inner = &response[brace_start + 1..end];
        search_start = end + 1;

        // Extract session_id field and validate
        let obj_session = extract_field(block_inner, "session_id");
        if let Some(ref sid) = obj_session {
            if sid != session_id {
                continue;
            }
        }

        // Extract filename (required)
        let filename = match extract_field(block_inner, "filename") {
            Some(f) => f,
            None => continue,
        };

        if !is_safe_filename(&filename) {
            continue;
        }

        // Check for delete
        if let Some(del_val) = extract_field(block_inner, "delete") {
            if del_val == "true" {
                files.push(ParsedFile {
                    filename,
                    content: String::new(),
                    patches: Vec::new(),
                    is_patch: false,
                    delete: true,
                    rename_to: None,
                });
                continue;
            }
        }

        // Check for rename
        if let Some(new_name) = extract_field(block_inner, "rename") {
            if is_safe_filename(&new_name) {
                files.push(ParsedFile {
                    filename,
                    content: String::new(),
                    patches: Vec::new(),
                    is_patch: false,
                    delete: false,
                    rename_to: Some(new_name),
                });
            }
            continue;
        }

        // Check for patches (nested array of objects with search/replace)
        if let Some(patches_array_content) = extract_array_block(block_inner, "patches") {
            let brace_blocks = extract_brace_blocks(&patches_array_content);
            let mut patches = Vec::new();
            for block in brace_blocks {
                let search = extract_multiline_field(&block, "search").unwrap_or_default();
                let replace = extract_multiline_field(&block, "replace").unwrap_or_default();
                if !search.is_empty() {
                    patches.push(SearchReplacePatch { search, replace });
                }
            }
            if !patches.is_empty() {
                files.push(ParsedFile {
                    filename,
                    content: String::new(),
                    patches,
                    is_patch: true,
                    delete: false,
                    rename_to: None,
                });
            }
            continue;
        }

        // Check for legacy single patch (for compatibility and robust fallback)
        if let Some(patch_block) = extract_nested_block(block_inner, "patch") {
            let search = extract_multiline_field(&patch_block, "search").unwrap_or_default();
            let replace = extract_multiline_field(&patch_block, "replace").unwrap_or_default();
            if !search.is_empty() {
                files.push(ParsedFile {
                    filename,
                    content: String::new(),
                    patches: vec![SearchReplacePatch { search, replace }],
                    is_patch: true,
                    delete: false,
                    rename_to: None,
                });
            }
            continue;
        }

        // Otherwise it's a create — extract content
        if let Some(content) = extract_multiline_field(block_inner, "content") {
            files.push(ParsedFile {
                filename,
                content,
                patches: Vec::new(),
                is_patch: false,
                delete: false,
                rename_to: None,
            });
        }
    }

    files
}

/// Extract a simple single-line field value: `key: value` or `key: "value"`
fn extract_field(block: &str, key: &str) -> Option<String> {
    for line in block.lines() {
        let trimmed = line.trim();
        // Match `key:` at the start of the line (but not `key_other:`)
        if let Some(rest) = trimmed.strip_prefix(key) {
            let rest = rest.trim_start();
            if let Some(value_part) = rest.strip_prefix(':') {
                let mut val = value_part.trim();
                // Strip trailing comma first
                val = val.strip_suffix(',').unwrap_or(val).trim();
                // Strip double quotes
                val = val.strip_prefix('"').unwrap_or(val);
                val = val.strip_suffix('"').unwrap_or(val);
                // Strip single quotes
                val = val.strip_prefix('\'').unwrap_or(val);
                val = val.strip_suffix('\'').unwrap_or(val);
                val = val.trim();
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

/// Extract a nested block: `key: { ... }` — returns the inner content
fn extract_nested_block(block: &str, key: &str) -> Option<String> {
    let pattern = format!("{}:", key);
    let pos = block.find(&pattern)?;
    let after_key = &block[pos + pattern.len()..];
    let brace_pos = after_key.find('{')?;
    let brace_start = pos + pattern.len() + brace_pos;

    let mut depth = 1;
    let bytes = block.as_bytes();
    let mut i = brace_start + 1;
    while i < bytes.len() {
        match bytes[i] {
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(block[brace_start + 1..i].to_string());
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// Extract content inside an array: `key: [ ... ]` — returns the inner content
fn extract_array_block(block: &str, key: &str) -> Option<String> {
    let pattern = format!("{}:", key);
    let pos = block.find(&pattern)?;
    let after_key = &block[pos + pattern.len()..];
    let bracket_pos = after_key.find('[')?;
    let bracket_start = pos + pattern.len() + bracket_pos;

    let mut depth = 1;
    let bytes = block.as_bytes();
    let mut i = bracket_start + 1;
    while i < bytes.len() {
        match bytes[i] {
            b'[' => depth += 1,
            b']' => {
                depth -= 1;
                if depth == 0 {
                    return Some(block[bracket_start + 1..i].to_string());
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// Extract all curly-brace blocks `{ ... }` at depth 1 inside a string
fn extract_brace_blocks(content: &str) -> Vec<String> {
    let mut blocks = Vec::new();
    let bytes = content.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'{' {
            let start = i;
            let mut depth = 1;
            i += 1;
            while i < bytes.len() {
                match bytes[i] {
                    b'{' => depth += 1,
                    b'}' => {
                        depth -= 1;
                        if depth == 0 {
                            blocks.push(content[start + 1..i].to_string());
                            break;
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
        }
        i += 1;
    }
    blocks
}

/// Extract a multiline field value — content that may span multiple lines.
/// Handles both inline `content: <text>` and code-fenced content,
/// stopping if it encounters a new field definition.
fn extract_multiline_field(block: &str, key: &str) -> Option<String> {
    let pattern = format!("{}:", key);
    let pos = block.find(&pattern)?;
    let after_key = &block[pos + pattern.len()..];
    let after_key = after_key.trim_start();

    // Check if content is in a code fence
    if after_key.starts_with("```") {
        // Find the closing fence
        let first_newline = after_key.find('\n')?;
        let content_start = first_newline + 1;
        let closing = after_key[content_start..].find("\n```")?;
        let content = &after_key[content_start..content_start + closing];
        return Some(content.to_string());
    }

    // Otherwise, collect lines until we see another field definition.
    let mut value_lines = Vec::new();
    let fields = [
        "session_id", "filename", "language", "content", "delete", 
        "rename", "patch", "patches", "search", "replace"
    ];

    for line in after_key.lines() {
        let trimmed = line.trim();
        let mut is_new_field = false;
        for f in &fields {
            let f_pattern = format!("{}:", f);
            if trimmed.starts_with(&f_pattern) {
                is_new_field = true;
                break;
            }
        }
        if is_new_field {
            break;
        }
        value_lines.push(line);
    }

    // Join the lines and trim trailing comma/whitespace
    let joined = value_lines.join("\n");
    let content = joined.trim().trim_end_matches(',').trim();
    if !content.is_empty() {
        let mut final_content = content;
        if final_content.starts_with('"') && final_content.ends_with('"') {
            final_content = &final_content[1..final_content.len() - 1];
        }
        Some(final_content.to_string())
    } else {
        None
    }
}

fn backup_to_obsolete(root: &Path, file_path: &Path, relative_filename: &str) {
    if !file_path.exists() || !file_path.is_file() {
        return;
    }
    let obsolete_dir = root.join(".uneven").join("obsolete");
    let safe_rel = relative_filename.replace('\\', "/");
    let target_path = obsolete_dir.join(&safe_rel);

    if let Some(parent) = target_path.parent() {
        let _ = fs::create_dir_all(parent);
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
    let _ = fs::copy(file_path, &final_target_path);
}

pub fn write_parsed_files(root: &std::path::Path, files: Vec<ParsedFile>) -> Result<()> {
    if files.is_empty() {
        return Ok(());
    }

    println!();
    println!(
        "{} {}",
        truecolor("  › ", 168, 200, 255),
        truecolor(
            &format!(
                "Requested {} file modification{}...",
                files.len(),
                if files.len() > 1 { "s" } else { "" }
            ),
            107,
            122,
            150
        )
    );
    println!();

    let mut overwrite_all = false;
    let mut index = IncrementalIndex::new(root);

    for file in files {
        let safe_filename = file.filename.replace('\\', "/");
        let file_path = root.join(&safe_filename);
        let norm_file_path = normalize_path(&file_path);

        let config = loader::load_config(root).ok();
        let ext_project = config
            .as_ref()
            .and_then(|c| c.knowledge.as_ref())
            .and_then(|k| k.external_project.as_ref())
            .map(std::path::PathBuf::from);

        let mut path_is_safe = norm_file_path.starts_with(normalize_path(root));
        if !path_is_safe {
            if let Some(ref ext) = ext_project {
                if norm_file_path.starts_with(normalize_path(ext)) {
                    path_is_safe = true;
                }
            }
        }

        if !path_is_safe {
            println!(
                "{} {}",
                truecolor("  ⚠ ", 255, 107, 53),
                truecolor(
                    &format!("Skipping unsafe path: {}", file.filename),
                    107,
                    122,
                    150
                )
            );
            continue;
        }

        let exists = file_path.exists();

        if file.delete {
            if exists {
                backup_to_obsolete(root, &file_path, &file.filename);
                if let Err(e) = fs::remove_file(&file_path) {
                    println!(
                        "{} {}",
                        truecolor("  ⚠ ", 255, 107, 53),
                        truecolor(
                            &format!("Failed to delete {}: {}", file.filename, e),
                            107,
                            122,
                            150
                        )
                    );
                } else {
                    index.remove_file(file_path.to_str().unwrap_or(&file.filename));
                    println!(
                        "{} {} {}",
                        truecolor("  ✓ ", 0, 255, 140),
                        truecolor(&file.filename, 232, 237, 245),
                        truecolor("(Deleted successfully)", 107, 122, 150)
                    );
                }
            } else {
                println!(
                    "{} {}",
                    truecolor("  ⚠ ", 255, 107, 53),
                    truecolor(
                        &format!("File {} does not exist to be deleted", file.filename),
                        107,
                        122,
                        150
                    )
                );
            }
        } else if let Some(ref new_name) = file.rename_to {
            let new_path = root.join(new_name.replace('\\', "/"));
            let norm_new_path = normalize_path(&new_path);

            let config = loader::load_config(root).ok();
            let ext_project = config
                .as_ref()
                .and_then(|c| c.knowledge.as_ref())
                .and_then(|k| k.external_project.as_ref())
                .map(std::path::PathBuf::from);

            let mut new_path_is_safe = norm_new_path.starts_with(normalize_path(root));
            if !new_path_is_safe {
                if let Some(ref ext) = ext_project {
                    if norm_new_path.starts_with(normalize_path(ext)) {
                        new_path_is_safe = true;
                    }
                }
            }

            if !new_path_is_safe {
                println!(
                    "{} {}",
                    truecolor("  ⚠ ", 255, 107, 53),
                    truecolor(
                        &format!("Skipping unsafe rename target path: {}", new_name),
                        107,
                        122,
                        150
                    )
                );
                continue;
            }
            if exists {
                if let Some(parent) = new_path.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if let Err(e) = fs::rename(&file_path, &new_path) {
                    println!(
                        "{} {}",
                        truecolor("  ⚠ ", 255, 107, 53),
                        truecolor(
                            &format!("Failed to rename {} to {}: {}", file.filename, new_name, e),
                            107,
                            122,
                            150
                        )
                    );
                } else {
                    index.remove_file(file_path.to_str().unwrap_or(&file.filename));
                    let hash = fs::read(&new_path)
                        .ok()
                        .map(|b| IncrementalIndex::hash_buffer(&b))
                        .unwrap_or_default();
                    index.mark_indexed_with_hash(
                        new_path.to_str().unwrap_or(new_name),
                        hash,
                        fs::metadata(&new_path).map(|m| m.len()).unwrap_or(0),
                        Vec::new(),
                    );

                    println!(
                        "{} {} {} {}",
                        truecolor("  ✓ ", 0, 255, 140),
                        truecolor(&file.filename, 232, 237, 245),
                        truecolor("moved to", 107, 122, 150),
                        truecolor(new_name, 232, 237, 245)
                    );
                }
            } else {
                println!(
                    "{} {}",
                    truecolor("  ⚠ ", 255, 107, 53),
                    truecolor(
                        &format!("File {} does not exist to be moved", file.filename),
                        107,
                        122,
                        150
                    )
                );
            }
        } else if file.is_patch {
            if !exists {
                println!(
                    "{} {}",
                    truecolor("  ⚠ ", 255, 107, 53),
                    truecolor(
                        &format!("Cannot apply patch: File {} does not exist", file.filename),
                        107,
                        122,
                        150
                    )
                );
                continue;
            }

            let mut current_content = match fs::read_to_string(&file_path) {
                Ok(c) => c,
                Err(e) => {
                    println!(
                        "{} {}",
                        truecolor("  ⚠ ", 255, 107, 53),
                        truecolor(
                            &format!("Failed to read {}: {}", file.filename, e),
                            107,
                            122,
                            150
                        )
                    );
                    continue;
                }
            };

            let mut all_applied = true;
            for patch in &file.patches {
                if current_content.contains(&patch.search) {
                    current_content = current_content.replace(&patch.search, &patch.replace);
                } else {
                    let search_lf = patch.search.replace("\r\n", "\n");
                    let content_lf = current_content.replace("\r\n", "\n");
                    if content_lf.contains(&search_lf) {
                        let replaced_lf =
                            content_lf.replace(&search_lf, &patch.replace.replace("\r\n", "\n"));
                        current_content = replaced_lf;
                    } else {
                        println!(
                            "{} {}",
                            truecolor("  ⚠ ", 255, 107, 53),
                            truecolor(
                                &format!("Could not find search block in {}", file.filename),
                                107,
                                122,
                                150
                            )
                        );
                        all_applied = false;
                        break;
                    }
                }
            }

            if all_applied {
                fs::write(&file_path, &current_content)?;

                let hash = IncrementalIndex::hash_buffer(current_content.as_bytes());
                if let Some(path_str) = file_path.to_str() {
                    index.mark_indexed_with_hash(
                        path_str,
                        hash,
                        current_content.len() as u64,
                        Vec::new(),
                    );
                }

                println!(
                    "{} {}{}",
                    truecolor("  ✓ ", 0, 255, 140),
                    truecolor(&file.filename, 232, 237, 245),
                    truecolor(" (Patched surgically)", 107, 122, 150)
                );
            }
        } else {
            if exists && !overwrite_all {
                print!(
                    "{} {}",
                    truecolor("  ? ", 255, 107, 53),
                    truecolor(
                        &format!("File {} exists. Overwrite? [y/n/a] ", file.filename),
                        107,
                        122,
                        150
                    )
                );
                std::io::stdout().flush()?;

                let mut choice = String::new();
                std::io::stdin().read_line(&mut choice)?;
                let choice = choice.trim().to_lowercase();

                if choice == "a" {
                    overwrite_all = true;
                } else if choice != "y" {
                    println!("     Skipping {}", file.filename);
                    continue;
                }
            }

            if exists {
                backup_to_obsolete(root, &file_path, &file.filename);
            }

            if let Some(parent) = file_path.parent() {
                fs::create_dir_all(parent)?;
            }

            fs::write(&file_path, &file.content)?;

            let hash = IncrementalIndex::hash_buffer(file.content.as_bytes());
            if let Some(path_str) = file_path.to_str() {
                index.mark_indexed_with_hash(path_str, hash, file.content.len() as u64, Vec::new());
            }

            let size_kb = (file.content.len() as f64 / 1024.0).to_string();
            println!(
                "{} {}{}",
                truecolor("  ✓ ", 0, 255, 140),
                truecolor(&file.filename, 232, 237, 245),
                truecolor(
                    &format!(" ({:.1} KB)", size_kb.parse::<f64>().unwrap_or(0.0)),
                    107,
                    122,
                    150
                )
            );
        }
    }
    let _ = index.save();
    println!();
    Ok(())
}

pub async fn run(
    task: String,
    provider_opt: Option<String>,
    model_opt: Option<String>,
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
            .template("  ↳ {spinner}")
            .unwrap(),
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
        system: Some(
            uneven_core::infrastructure::security::laws::get_context("askf")
                .replace("{session_id}", &session_id),
        ),
        history: None,
    };

    let start_time = std::time::Instant::now();
    let spinner_clone = spinner.clone();
    let first_token = Arc::new(AtomicBool::new(true));
    let first_token_clone = first_token.clone();

    let res = match infer_with_params_streaming(&prompt, &params, move |_token| {
        if first_token_clone.swap(false, Ordering::Relaxed) {
            let generating_frames = [
                format!(
                    "{} {}",
                    style("⠋").cyan(),
                    style("Generating files.  ").dim()
                ),
                format!(
                    "{} {}",
                    style("⠙").cyan(),
                    style("Generating files.. ").dim()
                ),
                format!(
                    "{} {}",
                    style("⠹").cyan(),
                    style("Generating files...").dim()
                ),
                format!(
                    "{} {}",
                    style("⠸").cyan(),
                    style("Generating files.  ").dim()
                ),
                format!(
                    "{} {}",
                    style("⠼").cyan(),
                    style("Generating files.. ").dim()
                ),
                format!(
                    "{} {}",
                    style("⠴").cyan(),
                    style("Generating files...").dim()
                ),
                format!(
                    "{} {}",
                    style("⠦").cyan(),
                    style("Generating files.  ").dim()
                ),
                format!(
                    "{} {}",
                    style("⠧").cyan(),
                    style("Generating files.. ").dim()
                ),
                format!(
                    "{} {}",
                    style("⠇").cyan(),
                    style("Generating files...").dim()
                ),
                format!(
                    "{} {}",
                    style("⠏").cyan(),
                    style("Generating files.  ").dim()
                ),
            ];
            let generating_frames_ref: Vec<&str> =
                generating_frames.iter().map(|s| s.as_str()).collect();
            spinner_clone.set_style(
                ProgressStyle::default_spinner()
                    .tick_strings(&generating_frames_ref)
                    .template("  ↳ {spinner}")
                    .unwrap(),
            );
        }
    })
    .await
    {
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

    let mut files = parse_file_objects(&answer, &session_id);
    if files.is_empty() {
        files = parse_files_with_id(&answer, &session_id);
    }
    if files.is_empty() {
        files = parse_files(&answer);
    }

    let has_files = !files.is_empty();
    write_parsed_files(&root, files)?;
    if has_files {
        let mut explanation = answer.clone();
        // Strip new object-format file blocks
        {
            let marker = "file: {";
            let mut stripped = String::new();
            let mut last_end = 0;
            let mut search_from = 0;
            while let Some(pos) = explanation[search_from..].find(marker) {
                let abs_pos = search_from + pos;
                let brace_start = abs_pos + marker.len() - 1;
                let mut depth = 1;
                let bytes = explanation.as_bytes();
                let mut i = brace_start + 1;
                let mut found_end = None;
                while i < bytes.len() {
                    match bytes[i] {
                        b'{' => depth += 1,
                        b'}' => {
                            depth -= 1;
                            if depth == 0 {
                                found_end = Some(i);
                                break;
                            }
                        }
                        _ => {}
                    }
                    i += 1;
                }
                if let Some(end) = found_end {
                    stripped.push_str(&explanation[last_end..abs_pos]);
                    last_end = end + 1;
                    search_from = end + 1;
                } else {
                    search_from = abs_pos + marker.len();
                }
            }
            stripped.push_str(&explanation[last_end..]);
            explanation = stripped;
        }
        // Strip FILE blocks and print summary
        let strip_pattern = format!(
            r#"(?i)FILE_{}[\"\']?\s*[:=]?\s*[\"\']?[<\[\{{\(]?[^\s\]\[}}{{\"\',;<>\(\)]+[\"\']?\s*[>\]}})]?\s*\n\s*```[\s\S]*?```\s*END_(?:FILE_)?{}\n?"#,
            session_id, session_id
        );
        if let Ok(re) = regex::Regex::new(&strip_pattern) {
            explanation = re.replace_all(&explanation, "").to_string();
        }

        // Strip general FILE blocks too
        if let Ok(re) = regex::Regex::new(
            r#"(?i)FILE[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n```[\s\S]*?```\s*END_FILE\n?"#,
        ) {
            explanation = re.replace_all(&explanation, "").to_string();
        }
        if let Ok(re) = regex::Regex::new(
            r#"(?i)FILE_[A-Z0-9]+[\"\']?\s*[:=]?\s*[\"\']?[<\[\{\(]?[^\s\]\[\}\{\"\',;<>\(\)]+[\"\']?\s*[>\]\}\)]?\s*\n\s*```[\s\S]*?```\s*END_(?:FILE_)?[A-Z0-9]+\n?"#,
        ) {
            explanation = re.replace_all(&explanation, "").to_string();
        }

        let explanation = explanation.trim().to_string();
        if !explanation.is_empty() {
            println!(
                "{} {}",
                truecolor("  › ", 168, 200, 255),
                truecolor("Summary:", 107, 122, 150)
            );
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
    } else {
        println!(
            "{}",
            truecolor("  › The LLM did not declare any files.", 107, 122, 150)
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
    fn test_parse_file_objects_create() {
        let response = "Here is the file:\n\n\
                        file: {\n\
                          session_id: ABC123,\n\
                          filename: src/index.js,\n\
                          language: javascript,\n\
                          content: ```javascript\n\
console.log('hello');\n\
const x = 42;\n\
```\n\
                        }\n\n\
                        Done.";
        let parsed = parse_file_objects(response, "ABC123");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].filename, "src/index.js");
        assert!(parsed[0].content.contains("console.log('hello');"));
        assert!(!parsed[0].is_patch);
        assert!(!parsed[0].delete);
    }

    #[test]
    fn test_parse_file_objects_patches() {
        let response = r#"file: {
        session_id: XYZ789,
        filename: src/main.rs,
        patches: [
          {
            search: old_code();,
            replace: new_code();
          }
        ]
        }"#;
        let parsed = parse_file_objects(response, "XYZ789");
        assert_eq!(parsed.len(), 1);
        assert!(parsed[0].is_patch);
        assert_eq!(parsed[0].patches[0].search, "old_code();");
        assert_eq!(parsed[0].patches[0].replace, "new_code();");
    }

    #[test]
    fn test_parse_file_objects_patch() {
        let response = r#"file: {
        session_id: XYZ789,
        filename: src/main.rs,
        patch: {
        search: old_code();,
        replace: new_code();
        }
        }"#;
        let parsed = parse_file_objects(response, "XYZ789");
        assert_eq!(parsed.len(), 1);
        assert!(parsed[0].is_patch);
        assert_eq!(parsed[0].patches[0].search, "old_code();");
        assert_eq!(parsed[0].patches[0].replace, "new_code();");
    }

    #[test]
    fn test_parse_file_objects_delete() {
        let response = r#"file: {
            session_id: DEL001,
            filename: src/old.rs,
            delete: true
            }"#;
        let parsed = parse_file_objects(response, "DEL001");
        assert_eq!(parsed.len(), 1);
        assert!(parsed[0].delete);
    }

    #[test]
    fn test_parse_file_objects_rename() {
        let response = r#"file: {
            session_id: REN001,
            filename: src/old_name.rs,
            rename: src/new_name.rs
            }"#;
        let parsed = parse_file_objects(response, "REN001");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].rename_to.as_deref(), Some("src/new_name.rs"));
    }

    #[test]
    fn test_parse_file_objects_wrong_session() {
        let response = r#"file: {
            session_id: OTHER1,
            filename: src/main.rs,
            delete: true
        }"#;
        let parsed = parse_file_objects(response, "ABC123");
        assert_eq!(parsed.len(), 0);
    }

    #[test]
    fn test_parse_file_objects_multiple_actions() {
        let response = "Some explanation.\n\n\
                        file: {\n\
                          session_id: \"ABC123\",\n\
                          filename: 'src/first.js',\n\
                          language: \"javascript\",\n\
                          content: ```javascript\n\
console.log('first');\n\
```\n\
                        }\n\n\
                        And here is the second file:\n\n\
                        file: {\n\
                          session_id: 'ABC123',\n\
                          filename: \"src/second.js\",\n\
                          delete: true,\n\
                        }\n";
        let parsed = parse_file_objects(response, "ABC123");
        assert_eq!(parsed.len(), 2);
        
        assert_eq!(parsed[0].filename, "src/first.js");
        assert!(parsed[0].content.contains("console.log('first');"));
        assert!(!parsed[0].delete);
        
        assert_eq!(parsed[1].filename, "src/second.js");
        assert!(parsed[1].delete);
    }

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
    fn test_is_safe_path_internal() {
        let root = Path::new("/home/user/project");
        let external = Path::new("/home/user/other");

        // Files inside root
        assert!(is_safe_path_internal("src/main.rs", root, Some(external)));
        assert!(is_safe_path_internal(
            "/home/user/project/src/main.rs",
            root,
            Some(external)
        ));

        // Files inside external project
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

        // Unsafe files outside both roots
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
        assert_eq!(
            parsed3[0].content.trim(),
            "export fn add(a: number, b: number) { return a + b; }"
        );
    }

    #[test]
    fn test_parse_files_with_patches() {
        let response = "Some text.\n\n\
                        FILE_SESSION123:\n\
                        src/index.js\n\
                        PATCH\n\
                        <<<<<<< SEARCH\n\
                        old_code();\n\
                        =======\n\
                        new_code();\n\
                        >>>>>>> REPLACE\n\
                        END_FILE_SESSION123\n\n\
                        Done.";
        let parsed = parse_files_with_id(response, "SESSION123");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].filename, "src/index.js");
        assert!(parsed[0].is_patch);
        assert_eq!(parsed[0].patches.len(), 1);
        assert_eq!(parsed[0].patches[0].search.trim(), "old_code();");
        assert_eq!(parsed[0].patches[0].replace.trim(), "new_code();");
    }

    #[test]
    fn test_parse_files_delete_and_rename() {
        let delete_response = "FILE_SESSION123:\n\
                               src/old_file.txt\n\
                               DELETE\n\
                               END_FILE_SESSION123";
        let parsed_del = parse_files_with_id(delete_response, "SESSION123");
        assert_eq!(parsed_del.len(), 1);
        assert_eq!(parsed_del[0].filename, "src/old_file.txt");
        assert!(parsed_del[0].delete);

        let rename_response = "FILE_SESSION123:\n\
                               src/old_name.txt\n\
                               RENAME: src/new_name.txt\n\
                               END_FILE_SESSION123";
        let parsed_ren = parse_files_with_id(rename_response, "SESSION123");
        assert_eq!(parsed_ren.len(), 1);
        assert_eq!(parsed_ren[0].filename, "src/old_name.txt");
        assert_eq!(parsed_ren[0].rename_to.as_deref(), Some("src/new_name.txt"));
    }

    #[test]
    fn test_backup_to_obsolete() {
        let temp_dir = tempfile::tempdir().unwrap();
        let root = temp_dir.path();

        // Create a fake project structure
        let src_dir = root.join("src");
        fs::create_dir_all(&src_dir).unwrap();

        let file_path = src_dir.join("main.rs");
        fs::write(&file_path, "fn main() { println!(\"hello\"); }").unwrap();

        // Call the backup function
        backup_to_obsolete(root, &file_path, "src/main.rs");

        // Verify the file was backed up in .uneven/obsolete/src/
        let obsolete_src = root.join(".uneven").join("obsolete").join("src");
        assert!(obsolete_src.exists());

        // Find the backed up file
        let mut entries = fs::read_dir(obsolete_src).unwrap();
        let entry = entries.next().unwrap().unwrap();
        let path = entry.path();

        let filename = path.file_name().unwrap().to_string_lossy();
        assert!(filename.starts_with("main_"));
        assert!(filename.ends_with(".rs"));

        let contents = fs::read_to_string(path).unwrap();
        assert_eq!(contents, "fn main() { println!(\"hello\"); }");
    }

    #[test]
    fn test_backup_to_obsolete_no_extension() {
        let temp_dir = tempfile::tempdir().unwrap();
        let root = temp_dir.path();

        let file_path = root.join("LICENSE");
        fs::write(&file_path, "MIT License").unwrap();

        backup_to_obsolete(root, &file_path, "LICENSE");

        let obsolete_dir = root.join(".uneven").join("obsolete");
        assert!(obsolete_dir.exists());

        let mut entries = fs::read_dir(obsolete_dir).unwrap();
        let entry = entries.next().unwrap().unwrap();
        let path = entry.path();

        let filename = path.file_name().unwrap().to_string_lossy();
        assert!(filename.starts_with("LICENSE_"));

        let contents = fs::read_to_string(path).unwrap();
        assert_eq!(contents, "MIT License");
    }
}
