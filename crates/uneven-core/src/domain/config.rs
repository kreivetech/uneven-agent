use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct BrainConfig {
    pub provider: String,
    pub model: String,
    pub api_key: Option<String>,
    pub temperature: f32,
    pub max_tokens: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct KnowledgeConfig {
    pub dirs: Vec<String>,
    pub files: Vec<String>,
    pub urls: Vec<String>,
    pub external_project: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct WatchConfig {
    pub terminal: String,
    pub auto_fix: bool,
    pub confirm_before_fix: bool,
    pub dirs: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct UnevenConfig {
    pub project_root: String,
    pub brain: BrainConfig,
    pub knowledge: KnowledgeConfig,
    pub watch: WatchConfig,
}
