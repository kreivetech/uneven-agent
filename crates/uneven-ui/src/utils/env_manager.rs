use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;

pub const KNOWN_KEY_VARS: &[(&str, &str, &str)] = &[
    ("GOOGLE_API_KEY", "Google Gemini", "AIzaSy..."),
    ("ANTHROPIC_API_KEY", "Anthropic Claude", "sk-ant-..."),
    ("OPENAI_API_KEY", "OpenAI (GPT / o-series)", "sk-proj-..."),
    ("DEEPSEEK_API_KEY", "DeepSeek Cloud", "sk-..."),
    ("GROQ_API_KEY", "Groq Cloud", "gsk_..."),
    ("MISTRAL_API_KEY", "Mistral AI", "secret-..."),
    ("OLLAMA_API", "Ollama Host", "http://localhost:11434"),
];

/// Reads known API keys from both `.env` at project root and active process environment.
pub fn load_provider_keys(root: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let env_path = root.join(".env");

    if let Ok(content) = fs::read_to_string(&env_path) {
        for line in content.lines() {
            let line = line.trim();
            if line.starts_with('#') || line.is_empty() {
                continue;
            }
            if let Some((k, v)) = line.split_once('=') {
                let clean_k = k.trim().to_string();
                let clean_v = v.trim().trim_matches('"').trim_matches('\'').to_string();
                map.insert(clean_k, clean_v);
            }
        }
    }

    for (var_name, _, _) in KNOWN_KEY_VARS {
        if !map.contains_key(*var_name)
            && let Ok(val) = std::env::var(var_name)
            && !val.is_empty()
        {
            map.insert(var_name.to_string(), val);
        }
    }

    map
}

/// Persists provided keys to the `.env` file at project root and sets process environment variables.
pub fn save_provider_keys(root: &Path, keys: &HashMap<String, String>) -> io::Result<()> {
    let env_path = root.join(".env");
    let mut existing_lines: Vec<String> = if env_path.exists() {
        fs::read_to_string(&env_path)?
            .lines()
            .map(|l| l.to_string())
            .collect()
    } else {
        Vec::new()
    };

    for (k, v) in keys {
        let trimmed_v = v.trim();
        if trimmed_v.is_empty() {
            continue;
        }

        // Apply immediately to current running process
        // SAFETY: set_var is used in single-threaded context or controlled UI actions
        unsafe {
            std::env::set_var(k, trimmed_v);
        }

        let prefix = format!("{}=", k);
        let mut found = false;
        for line in existing_lines.iter_mut() {
            if line.trim_start().starts_with(&prefix) {
                *line = format!("{}={}", k, trimmed_v);
                found = true;
                break;
            }
        }
        if !found {
            existing_lines.push(format!("{}={}", k, trimmed_v));
        }
    }

    fs::write(&env_path, existing_lines.join("\n") + "\n")?;
    Ok(())
}
