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

    #[error("Model not found: {0}")]
    ModelNotFound(String),

    #[error("Out of memory (OOM): {0}")]
    OutOfMemory(String),

    #[error("Inference interrupted by user")]
    Interrupted,

    #[error("Inference timed out: {0}")]
    Timeout(String),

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
