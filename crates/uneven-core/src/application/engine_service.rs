use crate::domain::{UnevenConfig, UnevenError};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::RwLock;

/// Main Uneven engine service (Application Layer)
pub struct UnevenEngine {
    config: RwLock<UnevenConfig>,
    initialized: AtomicBool,
}

impl UnevenEngine {
    pub fn new(config: UnevenConfig) -> Self {
        let _ = crate::infrastructure::PROJECT_ROOT.set(config.project_root.clone());
        UnevenEngine {
            config: RwLock::new(config),
            initialized: AtomicBool::new(false),
        }
    }

    /// Validates config and marks engine as ready. Idempotent — safe to call multiple times.
    pub async fn initialize(&self) -> Result<(), UnevenError> {
        if self.initialized.load(Ordering::Acquire) {
            return Ok(());
        }
        let config = self.config.read().await;
        if config.brain.provider.is_empty() {
            return Err(UnevenError::InitFailed("brain.provider is empty".to_string()));
        }
        if config.brain.model.is_empty() {
            return Err(UnevenError::InitFailed("brain.model is empty".to_string()));
        }
        drop(config);
        self.initialized.store(true, Ordering::Release);
        Ok(())
    }

    pub fn is_initialized(&self) -> bool {
        self.initialized.load(Ordering::Acquire)
    }

    pub async fn get_config(&self) -> UnevenConfig {
        self.config.read().await.clone()
    }

    pub async fn update_config(&self, config: UnevenConfig) -> Result<(), UnevenError> {
        if config.brain.provider.is_empty() {
            return Err(UnevenError::ConfigError("brain.provider is empty".to_string()));
        }
        if config.brain.model.is_empty() {
            return Err(UnevenError::ConfigError("brain.model is empty".to_string()));
        }
        *self.config.write().await = config;
        Ok(())
    }
}
