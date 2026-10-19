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

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ProjectInfo {
    pub name: String,
    pub path: PathBuf,
}

fn get_config_dir() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("XDG_CONFIG_HOME") {
        if !p.is_empty() {
            return Some(PathBuf::from(p));
        }
    }
    if let Ok(p) = std::env::var("HOME") {
        if !p.is_empty() {
            return Some(PathBuf::from(p).join(".config"));
        }
    }
    if let Ok(p) = std::env::var("APPDATA") {
        if !p.is_empty() {
            return Some(PathBuf::from(p));
        }
    }
    None
}

pub fn load_recent_projects() -> Vec<ProjectInfo> {
    if let Some(cfg) = get_config_dir() {
        let file = cfg.join("uneven").join("recent_projects.json");
        if let Ok(data) = std::fs::read_to_string(&file) {
            if let Ok(list) = serde_json::from_str::<Vec<ProjectInfo>>(&data) {
                return list.into_iter().filter(|p| p.path.exists()).collect();
            }
        }
    }
    Vec::new()
}

pub fn save_recent_projects(projects: &[ProjectInfo]) {
    if let Some(cfg) = get_config_dir() {
        let dir = cfg.join("uneven");
        let _ = std::fs::create_dir_all(&dir);
        let file = dir.join("recent_projects.json");
        if let Ok(data) = serde_json::to_string_pretty(projects) {
            let _ = std::fs::write(file, data);
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct AppState {
    pub project_root: Option<PathBuf>,
    pub active_project: Option<ProjectInfo>,
    pub recent_projects: Vec<ProjectInfo>,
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

    pub fn open_project(&mut self, path: PathBuf) {
        if !path.exists() {
            return;
        }

        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("project")
            .to_string();

        let proj = ProjectInfo {
            name: name.clone(),
            path: path.clone(),
        };

        self.project_root = Some(path.clone());
        self.active_project = Some(proj.clone());

        // Update recents list (move to top, deduplicate)
        self.recent_projects.retain(|p| p.path != path);
        self.recent_projects.insert(0, proj);
        save_recent_projects(&self.recent_projects);

        // Load project-specific configuration if present
        if let Ok(cfg) = uneven_core::infrastructure::config::loader::load_config(&path) {
            self.active_provider = cfg.brain.provider;
            self.active_model = cfg.brain.model;
        }

        // Reset transient state for the freshly opened project
        self.messages.clear();
        self.pod_histories.clear();
        self.pending_patch = None;
        self.thought_phase = None;
        self.thought_result = None;
        self.active_pod_id = None;
        self.pods = AgentPod::default_project_pods();
    }

    pub fn close_project(&mut self) {
        self.project_root = None;
        self.active_project = None;
        self.messages.clear();
        self.pod_histories.clear();
        self.pending_patch = None;
        self.thought_phase = None;
        self.thought_result = None;
        self.active_pod_id = None;
    }

    pub fn remove_recent_project(&mut self, path: &std::path::Path) {
        self.recent_projects.retain(|p| p.path != path);
        save_recent_projects(&self.recent_projects);
        if let Some(ref cur) = self.active_project {
            if cur.path == path {
                self.close_project();
            }
        }
    }
}

impl Default for AppState {
    fn default() -> Self {
        let recents = load_recent_projects();

        Self {
            project_root: None,
            active_project: None,
            recent_projects: recents,
            active_provider: "gemini".to_string(),
            active_model: "gemini-2.5-flash".to_string(),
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
            sessions: vec!["session 1".to_string()],
            active_session: "session 1".to_string(),
            show_model_modal: false,
            show_agent_dropdown: false,
        }
    }
}

