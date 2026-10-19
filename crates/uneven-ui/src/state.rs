use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use uneven_core::application::think_service::{ThoughtPhase, ThoughtResult};
use uneven_core::domain::pod::AgentPod;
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
    pub pods: Vec<AgentPod>,
    pub active_pod_id: Option<String>,
    pub pod_histories: HashMap<String, Vec<ChatMessage>>,
    pub auto_translate_to_en: bool,
    pub show_pods: bool,
    pub active_project: String,
    pub projects: Vec<String>,
    pub sessions: Vec<String>,
    pub active_session: String,
    pub show_model_modal: bool,
    pub show_agent_dropdown: bool,
}

impl AppState {
    pub fn active_pod(&self) -> Option<&AgentPod> {
        let pod_id = self.active_pod_id.as_ref()?;
        self.pods.iter().find(|p| &p.id == pod_id)
    }

    pub fn active_messages(&self) -> Vec<ChatMessage> {
        if let Some(ref id) = self.active_pod_id {
            self.pod_histories.get(id).cloned().unwrap_or_default()
        } else {
            self.messages.clone()
        }
    }

    pub fn push_active_message(&mut self, msg: ChatMessage) {
        if let Some(ref id) = self.active_pod_id {
            self.pod_histories.entry(id.clone()).or_default().push(msg);
        } else {
            self.messages.push(msg);
        }
    }
}

impl Default for AppState {
    fn default() -> Self {
        let root = uneven_core::infrastructure::config::loader::find_project_root(None);
        let project_name = root
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("meuapp")
            .to_string();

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
            pods: AgentPod::default_project_pods(),
            active_pod_id: None,
            pod_histories: HashMap::new(),
            auto_translate_to_en: true,
            show_pods: false,
            active_project: project_name.clone(),
            projects: vec![project_name, "meuapp2".to_string(), "meuapp3".to_string()],
            sessions: vec!["session 1".to_string(), "session 2".to_string()],
            active_session: "session 1".to_string(),
            show_model_modal: false,
            show_agent_dropdown: false,
        }
    }
}
