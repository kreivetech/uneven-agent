use thiserror::Error;

#[derive(Error, Debug)]
pub enum TimoroError {
    #[error("Initialization error: {0}")]
    InitFailed(String),

    #[error("IO error: {0}")]
    IoError(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    SerializationError(#[from] serde_json::Error),

    #[error("Knowledge base error: {0}")]
    KnowledgeError(String),

    #[error("Retrieval error: {0}")]
    RetrievalError(String),

    #[error("LLM error: {0}")]
    LlmError(String),

    #[error("Watcher error: {0}")]
    WatcherError(String),

    #[error("Agent error: {0}")]
    AgentError(String),

    #[error("Pentester error: {0}")]
    PentesterError(String),

    #[error("Configuration error: {0}")]
    ConfigError(String),

    #[error("Not initialized")]
    NotInitialized,

    #[error("Unknown error: {0}")]
    Unknown(String),
}

impl TimoroError {
    pub fn to_string(&self) -> String {
        format!("{}", self)
    }
}

impl AsRef<str> for TimoroError {
    fn as_ref(&self) -> &str {
        match self {
            TimoroError::InitFailed(s) => s,
            TimoroError::IoError(_e) => "IO error",
            TimoroError::SerializationError(_) => "Serialization error",
            TimoroError::KnowledgeError(s) => s,
            TimoroError::RetrievalError(s) => s,
            TimoroError::LlmError(s) => s,
            TimoroError::WatcherError(s) => s,
            TimoroError::AgentError(s) => s,
            TimoroError::PentesterError(s) => s,
            TimoroError::ConfigError(s) => s,
            TimoroError::NotInitialized => "Not initialized",
            TimoroError::Unknown(s) => s,
        }
    }
}
