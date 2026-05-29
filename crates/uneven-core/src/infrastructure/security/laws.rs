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

/// Returns the exact context string for the specified command.
pub fn get_context(command: &str) -> String {
    match command {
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
    }
}

/// Returns consolidated instructions for external AI agents (Cursor, Copilot, etc.)
pub fn get_agent_protocols() -> String {
    AGENT_RULES.to_string()
}
