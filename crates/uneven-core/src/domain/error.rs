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
