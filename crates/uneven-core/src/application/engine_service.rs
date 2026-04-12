use crate::domain::{UnevenConfig, UnevenError};
use std::sync::Arc;
use tokio::sync::RwLock;

/// Main Uneven engine service (Application Layer)
pub struct UnevenEngine {
    config: Arc<RwLock<UnevenConfig>>,
    initialized: Arc<RwLock<bool>>,
}

impl UnevenEngine {
    pub fn new(config: UnevenConfig) -> Self {
        UnevenEngine {
            config: Arc::new(RwLock::new(config)),
            initialized: Arc::new(RwLock::new(false)),
        }
    }

    pub async fn initialize(&self) -> Result<(), UnevenError> {
        let mut initialized = self.initialized.write().await;
        *initialized = true;
        Ok(())
    }

    pub async fn is_initialized(&self) -> Result<bool, UnevenError> {
        Ok(*self.initialized.read().await)
    }

    pub async fn get_config(&self) -> Result<UnevenConfig, UnevenError> {
        Ok(self.config.read().await.clone())
    }
}
