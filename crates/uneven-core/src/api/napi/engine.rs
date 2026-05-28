use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::sync::Arc;
use crate::application::UnevenEngine;
use crate::domain::UnevenConfig;
use crate::infrastructure::{llm, retrieval};
use super::types::EngineInfo;
use super::{ENGINE, UNEVEN_VERSION};
use super::error_utils::{to_napi_error, to_napi_invalid_arg};

#[napi]
pub async fn init_engine(config_json: String, threads: u32) -> Result<String> {
    let mut n = threads.max(1) as usize;
    let detector = crate::infrastructure::utils::hardware_detector::HardwareDetector::new();
    if let Ok(info) = detector.detect_system() {
        if info.is_weak_system {
            n = n.min(3);
            tracing::info!("napi: weak system detected. Capping Rayon global thread pool to {}", n);
        }
    }
    tracing::info!("napi: initializing Uneven engine (threads={})", n);

    if let Err(e) = rayon::ThreadPoolBuilder::new()
        .num_threads(n)
        .build_global()
    {
        tracing::warn!("napi: rayon thread pool init failed ({}); using rayon defaults", e);
    }

    if ENGINE.get().is_some() {
        return Err(Error::new(Status::GenericFailure, "[UE-01000001] engine already initialized"));
    }

    let config: UnevenConfig = serde_json::from_str(&config_json)
        .map_err(|e| to_napi_invalid_arg(e, "[UE-03000002]"))?;

    let engine = Arc::new(UnevenEngine::new(config));
    engine
        .initialize()
        .await
        .map_err(|e| to_napi_error(e, "[UE-01000003]"))?;

    ENGINE
        .set(engine)
        .map_err(|_| Error::new(Status::GenericFailure, "[UE-01000001] engine already initialized (concurrent call)"))?;

    Ok("Engine initialized successfully".to_string())
}

#[napi]
pub async fn init_llm_engine(provider: String, threads: u32) -> Result<String> {
    tracing::info!("Initializing LLM engine from napi (provider={}, threads={})", provider, threads);

    let model = if let Some(engine) = ENGINE.get() {
        engine.get_config().await.brain.model
    } else {
        return Err(Error::new(
            Status::GenericFailure,
            "[UE-01000002] init_llm_engine: engine not initialized — call init_engine first",
        ));
    };

    llm::init(&provider, &model, threads).await
        .map_err(|e| to_napi_error(e, "[UE-05000001]"))?;
    retrieval::init_store().await
        .map_err(|e| to_napi_error(e, "[UE-04000001]"))?;
    Ok(format!("LLM engine initialized (provider={}, model={})", provider, model))
}

#[napi]
pub async fn native_apply_fix(
    file_path: String,
    original: String,
    fixed: String,
) -> Result<()> {
    crate::infrastructure::agent::fix::apply_patch(&file_path, &original, &fixed)
        .await
        .map_err(|e| to_napi_error(e, "[UE-02000001]"))
}

#[napi]
pub fn get_version() -> String {
    UNEVEN_VERSION.to_string()
}

#[napi]
pub fn get_engine_info() -> EngineInfo {
    EngineInfo {
        version: UNEVEN_VERSION.to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[napi]
pub fn get_context(command: String) -> String {
    crate::infrastructure::security::laws::get_context(&command)
}

#[napi]
pub fn get_agent_protocols() -> String {
    crate::infrastructure::security::laws::get_agent_protocols()
}

#[napi]
pub fn sync_agent_protocols(project_root: String) -> Vec<String> {
    crate::infrastructure::security::agent_sync::sync_agent_protocols(&project_root)
}
