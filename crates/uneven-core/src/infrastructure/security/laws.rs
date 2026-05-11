//! Embedded Security Protocols (Blindados)
//! These protocols are compiled directly into the binary to ensure immutability.

pub const SECURITY_CONTEXT_LAW: &str = include_str!("../../../../../UNEVEN_SECURITY_CONTEXT.md");
pub const SESSION_PROTOCOL_LAW: &str = include_str!("../../../../../UNEVEN_SESSION_PROTOCOL.md");
pub const WRITE_LOCK_LAW: &str = include_str!("../../../../../UNEVEN_WRITE_LOCK_PROTOCOL.md");

pub const AGENT_GUIDELINES: &str = include_str!("../../../../../UNEVEN_FOR_LLM_AGENTS.md");
pub const LLMS_TXT_ADDENDUM: &str = include_str!("../../../../../UNEVEN_LLMS_TXT_ADDENDUM.md");

/// Returns the full set of embedded laws for AI context injection or audit.
pub fn get_blindados_laws() -> String {
    format!(
        "### SECURITY CONTEXT LAW\n{}\n\n### SESSION PROTOCOL LAW\n{}\n\n### WRITE LOCK LAW\n{}",
        SECURITY_CONTEXT_LAW,
        SESSION_PROTOCOL_LAW,
        WRITE_LOCK_LAW
    )
}

/// Returns consolidated instructions for external AI agents (Cursor, Copilot, etc.)
pub fn get_agent_protocols() -> String {
    format!(
        "{}\n\n---\n\n{}",
        AGENT_GUIDELINES,
        LLMS_TXT_ADDENDUM
    )
}
