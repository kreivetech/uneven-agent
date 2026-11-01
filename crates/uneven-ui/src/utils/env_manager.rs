use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use uneven_core::infrastructure::utils::paths::binary_root_dir;

pub const PROVIDER_KEY_VARS: &[(&str, &str, &str, &str)] = &[
    (
        "GOOGLE_API_KEY",
        "Google Gemini",
        "AIzaSy...",
        "Fast multimodal and code reasoning engine",
    ),
    (
        "ANTHROPIC_API_KEY",
        "Anthropic Claude",
        "sk-ant-...",
        "High-level architectural audit and synthesis engine",
    ),
    (
        "OPENAI_API_KEY",
        "OpenAI (GPT / o-series)",
        "sk-proj-...",
        "General reasoning and coding models",
    ),
    (
        "DEEPSEEK_API_KEY",
        "DeepSeek Cloud",
        "sk-...",
        "Deep mathematical reasoning and code analysis",
    ),
    (
        "GROQ_API_KEY",
        "Groq Cloud",
        "gsk_...",
        "Ultra-low latency Llama inference",
    ),
    (
        "MISTRAL_API_KEY",
        "Mistral AI",
        "secret-...",
        "Codestral and Mistral Large models",
    ),
    (
        "OLLAMA_API",
        "Ollama (Local)",
        "http://localhost:11434",
        "Self-hosted local offline model host",
    ),
];

pub const DATABASE_KEY_VARS: &[(&str, &str, &str, &str)] = &[
    (
        "DATABASE_URL",
        "Database Connection URI",
        "postgres://user:password@localhost:5432/dbname",
        "Connection string for PostgreSQL, MySQL, SQLite, or MariaDB",
    ),
    (
        "DB_API_KEY",
        "Database Access Token / API Key",
        "eyJh... or service token",
        "Authentication bearer key for Supabase, Neon, Turso, or PlanetScale",
    ),
];

/// Returns the global `.env` file location inside Uneven's binary root directory.
pub fn global_env_file() -> PathBuf {
    let dir = binary_root_dir();
    let _ = fs::create_dir_all(&dir);
    dir.join(".env")
}

/// Reads all credentials from the binary root `.env`, project `.env`, and active process environment.
pub fn load_all_env_keys(root: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();

    // 1. Read from global binary root .env
    let global_env = global_env_file();
    if let Ok(content) = fs::read_to_string(&global_env) {
        parse_env_lines_into_map(&content, &mut map);
    }

    // 2. Read from active project root .env (if present)
    let project_env = root.join(".env");
    if project_env.exists() && project_env != global_env {
        if let Ok(content) = fs::read_to_string(&project_env) {
            parse_env_lines_into_map(&content, &mut map);
        }
    }

    // 3. Fallback to process environment variables
    for (var_name, _, _, _) in PROVIDER_KEY_VARS.iter().chain(DATABASE_KEY_VARS.iter()) {
        if !map.contains_key(*var_name) {
            if let Ok(val) = std::env::var(var_name) {
                let trimmed = val.trim().to_string();
                if !trimmed.is_empty() {
                    map.insert(var_name.to_string(), trimmed);
                }
            }
        }
    }

    map
}

fn parse_env_lines_into_map(content: &str, map: &mut HashMap<String, String>) {
    for line in content.lines() {
        let line = line.trim();
        if line.starts_with('#') || line.is_empty() {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let clean_k = k.trim().to_string();
            let clean_v = v.trim().trim_matches('"').trim_matches('\'').to_string();
            if !clean_v.is_empty() {
                map.insert(clean_k, clean_v);
            }
        }
    }
}

/// Saves credentials securely into the global binary root `.env` and immediately applies to the process.
pub fn save_all_env_keys(keys: &HashMap<String, String>) -> io::Result<()> {
    let env_path = global_env_file();
    let mut existing_lines: Vec<String> = if env_path.exists() {
        fs::read_to_string(&env_path)?
            .lines()
            .map(|l| l.to_string())
            .collect()
    } else {
        vec![
            "# Uneven Global Environment & Credentials".to_string(),
            "# Stored in uneven binary root directory".to_string(),
        ]
    };

    for (k, v) in keys {
        let trimmed_v = v.trim();

        // Apply immediately to current running process
        // SAFETY: set_var / remove_var called in controlled user interaction
        unsafe {
            if trimmed_v.is_empty() {
                std::env::remove_var(k);
            } else {
                std::env::set_var(k, trimmed_v);
            }
        }

        let prefix = format!("{}=", k);
        let mut found = false;
        for line in existing_lines.iter_mut() {
            if line.trim_start().starts_with(&prefix) {
                if trimmed_v.is_empty() {
                    *line = String::new();
                } else {
                    *line = format!("{}={}", k, trimmed_v);
                }
                found = true;
                break;
            }
        }
        if !found && !trimmed_v.is_empty() {
            existing_lines.push(format!("{}={}", k, trimmed_v));
        }
    }

    // Filter out blank lines and write
    existing_lines.retain(|l| !l.trim().is_empty());
    fs::write(&env_path, existing_lines.join("\n") + "\n")?;
    Ok(())
}

/// Backward compatibility helper
#[allow(dead_code)]
pub fn load_provider_keys(root: &Path) -> HashMap<String, String> {
    load_all_env_keys(root)
}

/// Backward compatibility helper
#[allow(dead_code)]
pub fn save_provider_keys(_root: &Path, keys: &HashMap<String, String>) -> io::Result<()> {
    save_all_env_keys(keys)
}
