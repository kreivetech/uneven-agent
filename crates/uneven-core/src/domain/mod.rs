use std::sync::OnceLock;

pub mod config;
pub mod database;
pub mod error;

pub use config::UnevenConfig;
pub use database::*;
pub use error::UnevenError;

pub static PROJECT_ROOT: OnceLock<String> = OnceLock::new();
