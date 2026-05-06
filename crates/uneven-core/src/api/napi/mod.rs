use std::sync::{Arc, OnceLock};
use crate::application::UnevenEngine;
use napi::bindgen_prelude::*;
use napi_derive::napi;

pub mod types;
pub mod engine;
pub mod llm;
pub mod retrieval;
pub mod pentester;
pub mod database;
pub mod git;
pub mod snapshots;
pub mod scanner;
pub mod chunker;
pub mod router;
pub mod session;
pub mod error_utils;

pub static ENGINE: OnceLock<Arc<UnevenEngine>> = OnceLock::new();
pub const UNEVEN_VERSION: &str = env!("CARGO_PKG_VERSION");

#[napi]
pub async fn external_infer(
    _prompt: String,
    provider: String,
    _model: String,
    _max_tokens: u32,
) -> Result<String> {
    Err(Error::new(
        Status::GenericFailure,
        format!("external_infer: use TypeScript for provider={}", provider),
    ))
}
