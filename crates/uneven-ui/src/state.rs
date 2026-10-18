use std::path::PathBuf;
use std::time::Duration;
use uneven_core::application::think_service::{ThoughtPhase, ThoughtResult};
use uneven_core::infrastructure::patch::FileObject;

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
}

impl Default for AppState {
    fn default() -> Self {
        let root = uneven_core::infrastructure::config::loader::find_project_root(None);
        Self {
            project_root: root,
            active_provider: "default".to_string(),
            active_model: "default".to_string(),
            thought_phase: None,
            thought_result: None,
            pending_patch: None,
            telemetry: TelemetryData::default(),
        }
    }
}
