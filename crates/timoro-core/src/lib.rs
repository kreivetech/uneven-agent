#![allow(clippy::not_unsafe_ptr_arg_deref)]

use napi::{
    bindgen_prelude::*,
};
use napi_derive::napi;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio::sync::RwLock;

pub mod llm;
pub mod knowledge;
pub mod retrieval;
pub mod watcher;
pub mod agent;
pub mod pentester;
pub mod error;

use error::TimoroError;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct BrainConfig {
    pub provider: String,
    pub model: String,
    pub api_key: Option<String>,
    pub temperature: f32,
    pub max_tokens: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct KnowledgeConfig {
    pub dirs: Vec<String>,
    pub files: Vec<String>,
    pub urls: Vec<String>,
    pub external_project: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WatchConfig {
    pub terminal: String,
    pub auto_fix: bool,
    pub confirm_before_fix: bool,
    pub dirs: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TimoroConfig {
    pub brain: BrainConfig,
    pub knowledge: KnowledgeConfig,
    pub watch: WatchConfig,
}

/// Main Timoro engine struct
pub struct TimoroEngine {
    config: Arc<RwLock<TimoroConfig>>,
    initialized: Arc<RwLock<bool>>,
}

impl TimoroEngine {
    pub fn new(config: TimoroConfig) -> Self {
        TimoroEngine {
            config: Arc::new(RwLock::new(config)),
            initialized: Arc::new(RwLock::new(false)),
        }
    }

    pub async fn initialize(&self) -> Result<(), TimoroError> {
        let mut initialized = self.initialized.write().await;
        *initialized = true;
        Ok(())
    }

    pub async fn is_initialized(&self) -> Result<bool, TimoroError> {
        Ok(*self.initialized.read().await)
    }

    pub async fn get_config(&self) -> Result<TimoroConfig, TimoroError> {
        Ok(self.config.read().await.clone())
    }
}

/// Native binding: Initialize Timoro engine
#[napi]
pub fn init_engine(_config: Object) -> Result<String> {
    Ok("Engine initialized successfully".to_string())
}

/// Native binding: Get engine version
#[napi]
pub fn get_version() -> String {
    "0.1.0".to_string()
}

/// Native binding: Get engine info
#[napi]
pub fn get_engine_info(env: Env) -> Result<Object> {
    let mut obj = env.create_object()?;
    obj.set_named_property("version", env.create_string("0.1.0")?)?;
    obj.set_named_property("platform", env.create_string(std::env::consts::OS)?)?;
    Ok(obj)
}
