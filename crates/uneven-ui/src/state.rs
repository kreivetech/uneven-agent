use std::path::PathBuf;
use std::time::Duration;
use uneven_core::application::think_service::{ThoughtPhase, ThoughtResult};
use uneven_core::infrastructure::patch::FileObject;

#[derive(Clone, Debug, PartialEq)]
pub enum MessageRole {
    User,
    Assistant,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ChatMessage {
    pub id: String,
    pub role: MessageRole,
    pub text: String,
    pub files: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TelemetryData {
    pub tokens_used: usize,
    pub prompt_tokens: usize,
    pub completion_tokens: usize,
    pub cost: f64,
    pub saved: f64,
    pub elapsed: Duration,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AppState {
    pub project_root: PathBuf,
    pub active_provider: String,
    pub active_model: String,
    pub thought_phase: Option<ThoughtPhase>,
    pub thought_result: Option<ThoughtResult>,
    pub pending_patch: Option<FileObject>,
    pub telemetry: TelemetryData,
    pub messages: Vec<ChatMessage>,
    pub is_reasoning: bool,
    pub multi_agent_mode: bool,
    pub active_subagent_info: Option<String>,
}

impl Default for AppState {
    fn default() -> Self {
        let root = uneven_core::infrastructure::config::loader::find_project_root(None);
        let (provider, model) = match uneven_core::infrastructure::config::loader::load_config(&root) {
            Ok(cfg) => (cfg.brain.provider, cfg.brain.model),
            Err(_) => ("gemini".to_string(), "gemini-2.5-flash".to_string()),
        };

        Self {
            project_root: root,
            active_provider: provider,
            active_model: model,
            thought_phase: None,
            thought_result: None,
            pending_patch: None,
            telemetry: TelemetryData::default(),
            messages: Vec::new(),
            is_reasoning: false,
            multi_agent_mode: false,
            active_subagent_info: None,
        }
    }
}
