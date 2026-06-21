//! Embedded Security Protocols (Blindados)
//! These protocols are compiled directly into the binary to ensure immutability.

pub const CONTEXT_ANALYZE: &str = include_str!("../../../../../uneven-contexts/internal/analyze.md");
pub const CONTEXT_ASK: &str = include_str!("../../../../../uneven-contexts/internal/ask.md");
pub const CONTEXT_ASKF: &str = include_str!("../../../../../uneven-contexts/internal/askf.md");
pub const CONTEXT_FIX: &str = include_str!("../../../../../uneven-contexts/internal/fix.md");
pub const CONTEXT_PENTEST: &str = include_str!("../../../../../uneven-contexts/internal/pentest.md");
pub const CONTEXT_CHAT: &str = include_str!("../../../../../uneven-contexts/internal/chat.md");
pub const CONTEXT_CI: &str = include_str!("../../../../../uneven-contexts/internal/ci.md");
pub const CONTEXT_DOCS: &str = include_str!("../../../../../uneven-contexts/internal/docs.md");
pub const CONTEXT_EXPLAIN: &str = include_str!("../../../../../uneven-contexts/internal/explain.md");
pub const CONTEXT_REVIEW: &str = include_str!("../../../../../uneven-contexts/internal/review.md");
pub const CONTEXT_SHELL: &str = include_str!("../../../../../uneven-contexts/internal/shell.md");

pub const AGENT_RULES: &str = include_str!("../../../../../uneven-contexts/external-agents/agent-rules.md");

pub const DEFAULT_PERSONA: &str = "You are Snatchy, a senior software engineer and QA specialist. Your goal is to write clean, compile-ready code, analyze system logic, diagnose issues, and help the user build their project with strict engineering standards.";

/// Returns the exact context string for the specified command.
pub fn get_context(command: &str) -> String {
    let base = match command {
        "analyze" => CONTEXT_ANALYZE.to_string(),
        "ask" => CONTEXT_ASK.to_string(),
        "askf" => CONTEXT_ASKF.to_string(),
        "fix" | "watch" | "start" => CONTEXT_FIX.to_string(),
        "pentest" => CONTEXT_PENTEST.to_string(),
        "chat" => CONTEXT_CHAT.to_string(),
        "ci" => CONTEXT_CI.to_string(),
        "docs" => CONTEXT_DOCS.to_string(),
        "explain" => CONTEXT_EXPLAIN.to_string(),
        "review" => CONTEXT_REVIEW.to_string(),
        "shell" => CONTEXT_SHELL.to_string(),
        _ => CONTEXT_ASK.to_string(),
    };

    let mut custom_rules = String::new();
    let mut skills_content = String::new();
    let mut custom_persona = None;

    // Dynamically load project-level custom rules/guidelines (e.g. AGENTS.md or rules.md)
    if let Ok(cwd) = std::env::current_dir() {
        let paths_to_check = vec![
            cwd.join(".uneven").join("rules.md"),
            cwd.join(".agents").join("AGENTS.md"),
        ];

        for path in paths_to_check {
            if path.exists() && path.is_file() {
                if let Ok(rules) = std::fs::read_to_string(&path) {
                    custom_rules = rules;
                    break; // Use the first found file
                }
            }
        }

        // Dynamically load custom workspace skills (e.g. .agents/skills/* or .uneven/skills/*)
        let mut skills_dirs = vec![
            cwd.join(".agents").join("skills"),
            cwd.join(".uneven").join("skills"),
        ];

        if let Ok(config) = crate::infrastructure::config::loader::load_config(&cwd) {
            custom_persona = config.persona.clone();
            if let Some(ref custom_skills) = config.skills {
                let custom_path = std::path::PathBuf::from(custom_skills);
                if custom_path.is_absolute() {
                    skills_dirs.push(custom_path);
                } else {
                    skills_dirs.push(cwd.join(custom_path));
                }
            }
        }

        for dir in skills_dirs {
            if dir.exists() && dir.is_dir() {
                if let Ok(entries) = std::fs::read_dir(dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if path.is_file() && path.extension().is_some_and(|ext| ext == "md") {
                            if let Ok(content) = std::fs::read_to_string(&path) {
                                skills_content.push_str(&format!("\n--- Skill: {} ---\n", path.file_stem().unwrap().to_string_lossy()));
                                skills_content.push_str(&content);
                            }
                        } else if path.is_dir() {
                            let skill_md = path.join("SKILL.md");
                            if skill_md.exists() && skill_md.is_file() {
                                if let Ok(content) = std::fs::read_to_string(&skill_md) {
                                    skills_content.push_str(&format!("\n--- Skill: {} ---\n", path.file_name().unwrap().to_string_lossy()));
                                    skills_content.push_str(&content);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut final_context = String::new();

    // Inject persona
    final_context.push_str("=== AGENT PERSONA ===\n");
    if let Some(ref pers) = custom_persona {
        final_context.push_str(pers);
    } else {
        final_context.push_str(DEFAULT_PERSONA);
    }
    final_context.push_str("\n\n");

    final_context.push_str(&base);

    if !custom_rules.is_empty() {
        final_context.push_str("\n\n=== ADDITIONAL WORKSPACE GUIDELINES ===\n");
        final_context.push_str(&custom_rules);
    }

    if !skills_content.is_empty() {
        final_context.push_str("\n\n=== ADDITIONAL WORKSPACE SKILLS ===\n");
        final_context.push_str(&skills_content);
    }

    final_context
}

/// Returns consolidated instructions for external AI agents (Cursor, Copilot, etc.)
pub fn get_agent_protocols() -> String {
    AGENT_RULES.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use std::fs;
    use std::env;
    use std::sync::Mutex;

    static TEST_MUTEX: Mutex<()> = Mutex::new(());

    #[test]
    fn test_get_context_appends_agents_rules() {
        let _lock = TEST_MUTEX.lock().unwrap();
        let current_dir = env::current_dir().unwrap();
        let temp = tempdir().unwrap();
        env::set_current_dir(temp.path()).unwrap();

        fs::create_dir(temp.path().join(".agents")).unwrap();
        fs::write(temp.path().join(".agents/AGENTS.md"), "My custom guidelines").unwrap();

        let ctx = get_context("ask");
        assert!(ctx.contains("=== ADDITIONAL WORKSPACE GUIDELINES ==="));
        assert!(ctx.contains("My custom guidelines"));

        env::set_current_dir(current_dir).unwrap();
    }

    #[test]
    fn test_get_context_appends_agents_skills() {
        let _lock = TEST_MUTEX.lock().unwrap();
        let current_dir = env::current_dir().unwrap();
        let temp = tempdir().unwrap();
        env::set_current_dir(temp.path()).unwrap();

        fs::create_dir_all(temp.path().join(".agents/skills/my_skill")).unwrap();
        fs::write(temp.path().join(".agents/skills/my_skill/SKILL.md"), "SKILL_CONTENT_HERE").unwrap();

        let ctx = get_context("ask");
        assert!(ctx.contains("=== ADDITIONAL WORKSPACE SKILLS ==="));
        assert!(ctx.contains("SKILL_CONTENT_HERE"));

        env::set_current_dir(current_dir).unwrap();
    }

    #[test]
    fn test_get_context_appends_config_skills() {
        let _lock = TEST_MUTEX.lock().unwrap();
        let current_dir = env::current_dir().unwrap();
        let temp = tempdir().unwrap();
        env::set_current_dir(temp.path()).unwrap();

        // 1. Create a custom skills dir
        let custom_skills_dir = temp.path().join("my_custom_skills");
        fs::create_dir_all(custom_skills_dir.join("test_skill")).unwrap();
        fs::write(custom_skills_dir.join("test_skill/SKILL.md"), "CUSTOM_SKILL_CONTENT").unwrap();

        // 2. Create the config in the project cache directory
        let cache_dir = crate::infrastructure::utils::paths::project_cache_dir(temp.path());
        fs::create_dir_all(&cache_dir).unwrap();
        
        let config_json = serde_json::json!({
            "projectRoot": temp.path().to_string_lossy().to_string(),
            "brain": {
                "provider": "local",
                "model": "test-model"
            },
            "skills": custom_skills_dir.to_string_lossy().to_string()
        });
        fs::write(cache_dir.join("config.json"), serde_json::to_string_pretty(&config_json).unwrap()).unwrap();

        // 3. Call get_context and assert it contains our custom skill content
        let ctx = get_context("ask");
        assert!(ctx.contains("=== ADDITIONAL WORKSPACE SKILLS ==="));
        assert!(ctx.contains("CUSTOM_SKILL_CONTENT"));

        // Clean up the cache directory
        let _ = fs::remove_dir_all(cache_dir);

        env::set_current_dir(current_dir).unwrap();
    }
}
