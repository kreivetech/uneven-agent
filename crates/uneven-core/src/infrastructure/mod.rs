pub mod llm;
pub mod retrieval;
pub mod knowledge;
pub mod watcher;
pub mod pentester;
pub mod git;
pub mod agent;

use std::sync::OnceLock;
pub static PROJECT_ROOT: OnceLock<String> = OnceLock::new();
