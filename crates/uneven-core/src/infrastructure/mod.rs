pub mod llm;
pub mod retrieval;
pub mod knowledge;
pub mod watcher;
pub mod pentester;
pub mod git;
pub mod agent;
pub mod snapshots;
pub mod session;

use std::sync::OnceLock;
pub static PROJECT_ROOT: OnceLock<String> = OnceLock::new();
