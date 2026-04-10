use thiserror::Error;

#[derive(Error, Debug)]
pub enum UnevenError {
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


impl AsRef<str> for UnevenError {
    fn as_ref(&self) -> &str {
        match self {
            UnevenError::InitFailed(s) => s,
            UnevenError::IoError(_e) => "IO error",
            UnevenError::SerializationError(_) => "Serialization error",
            UnevenError::KnowledgeError(s) => s,
            UnevenError::RetrievalError(s) => s,
            UnevenError::LlmError(s) => s,
            UnevenError::WatcherError(s) => s,
            UnevenError::AgentError(s) => s,
            UnevenError::PentesterError(s) => s,
            UnevenError::ConfigError(s) => s,
            UnevenError::NotInitialized => "Not initialized",
            UnevenError::Unknown(s) => s,
        }
    }
}
